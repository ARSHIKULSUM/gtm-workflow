import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { extractEmployeeHint, extractPublishedAddress, inferIndustryFromSelfDescription } from './site-facts.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { normalizeDomain } from '../../utils/domain.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { crawlCompanySite, type FetchedPage } from '../../integrations/website/fetcher.js';
import { detectTechnologies } from '../../integrations/tech/wappalyzer.js';
import { parseEmployeeCount, parseInfobox } from '../../integrations/wikipedia/wikipedia.js';
import {
  enrichCompanyOnApollo,
  fundingStageOf,
  headquartersOf,
  isApolloAvailable,
  isApolloRateLimited,
  revenueOf,
  searchPeopleOnApollo,
  subIndustryOf,
  technologiesOf,
} from '../../integrations/apollo/apollo.js';
import { httpRequest } from '../../integrations/http/client.js';
import { listFieldEvidence } from '../verification/field-store.js';
import type { CompanyRecord, ContactRecord, EnrichmentCandidate, EnrichmentProvider } from './provider.js';
import type { IcpSearchCriteria } from '../../integrations/types.js';

const log = logger.child('providers');

function usageFor(name: string): { calls: number; failures: number; lastUsedAt: string | null } {
  const rows = db
    .select()
    .from(schema.providerUsage)
    .where(eq(schema.providerUsage.provider, name))
    .all();
  return {
    calls: rows.length,
    failures: rows.filter((row) => !row.success).length,
    lastUsedAt: rows.length ? rows[rows.length - 1]?.createdAt ?? null : null,
  };
}

// ---------------------------------------------------------------------------
// 1. Existing verified database information
// ---------------------------------------------------------------------------
export class DatabaseProvider implements EnrichmentProvider {
  readonly name = 'database';
  readonly priority = 1;

  async enrichCompany(company: CompanyRecord): Promise<EnrichmentCandidate[]> {
    return listFieldEvidence('company', company.id)
      .filter((row) => row.isCurrent && row.value)
      .map((row) => ({
        field: row.field,
        value: row.value,
        source: row.source,
        sourceUrl: row.sourceUrl,
        method: row.method as EnrichmentCandidate['method'],
        notes: 'already stored and verified in the local database',
      }));
  }

  async enrichContact(contact: ContactRecord): Promise<EnrichmentCandidate[]> {
    return listFieldEvidence('contact', contact.id)
      .filter((row) => row.isCurrent && row.value)
      .map((row) => ({
        field: row.field,
        value: row.value,
        source: row.source,
        sourceUrl: row.sourceUrl,
        method: row.method as EnrichmentCandidate['method'],
        notes: 'already stored and verified in the local database',
      }));
  }

  getAvailableFields(entityType: 'company' | 'contact'): string[] {
    return entityType === 'company'
      ? ['name', 'domain', 'website', 'industry', 'subIndustry', 'description', 'products', 'targetCustomers',
        'headquarters', 'country', 'state', 'city', 'employeeCount', 'revenueEstimate', 'fundingStage',
        'careersUrl', 'linkedinUrl', 'technologies']
      : ['fullName', 'jobTitle', 'department', 'seniority', 'email', 'phone', 'profileUrl', 'location'];
  }

  getProviderStatus() {
    return { name: this.name, configured: true, requiresKey: null, note: 'local SQLite database - always available' };
  }

  getUsageInformation() {
    return { name: this.name, ...usageFor(this.name) };
  }
}

// ---------------------------------------------------------------------------
// 2. Apollo (optional)
// ---------------------------------------------------------------------------
export class ApolloProvider implements EnrichmentProvider {
  readonly name = 'apollo';
  readonly priority = 2;

  async enrichCompany(company: CompanyRecord): Promise<EnrichmentCandidate[]> {
    if (!isApolloAvailable()) return [];
    // The plan limit is spent: asking again would only cost time.
    if (isApolloRateLimited()) return [];
    const outcome = await enrichCompanyOnApollo({
      domain: company.domain,
      linkedinUrl: company.linkedinUrl,
      name: company.name,
    });
    if (outcome.status === 'credits' || outcome.status === 'rate_limited' || outcome.status === 'error') {
      // Nothing was answered, so the company is asked again when Apollo can
      // answer. Marking it now would lose the company for good.
      return [];
    }
    const organization = outcome.status === 'ok' ? outcome.organization : null;
    // The company was asked about, so it is not asked again. Apollo does not
    // know every company, and every question costs a credit.
    if (!company.apolloCheckedAt) {
      db.update(schema.companies)
        .set({ apolloCheckedAt: new Date().toISOString() })
        .where(eq(schema.companies.id, company.id))
        .run();
    }
    if (!organization) return [];

    // The organization id is the key of the company inside Apollo. It is kept
    // on the company, because the job postings and the people of a company are
    // only reachable by that id.
    if (organization.id && organization.id !== company.apolloOrganizationId) {
      db.update(schema.companies)
        .set({ apolloOrganizationId: organization.id })
        .where(eq(schema.companies.id, company.id))
        .run();
    }

    const out: EnrichmentCandidate[] = [];
    const sourceUrl = organization.website_url ?? organization.primary_domain ?? null;
    const push = (field: string, value: string | number | null | undefined): void => {
      if (value === null || value === undefined) return;
      if (!String(value).trim()) return;
      out.push({
        field,
        value: value as string | number,
        source: this.name,
        sourceUrl,
        method: 'observed',
        notes: 'Apollo organization record',
      });
    };

    push('description', organization.short_description);
    push('industry', organization.industry);
    push('subIndustry', subIndustryOf(organization));
    push('headquarters', headquartersOf(organization));
    push('country', organization.country);
    push('state', organization.state);
    push('city', organization.city);
    push('employeeCount', organization.estimated_num_employees);
    push('revenueEstimate', revenueOf(organization));
    push('fundingStage', fundingStageOf(organization));
    push('linkedinUrl', organization.linkedin_url);
    push('website', organization.website_url);

    // Apollo lists every technology it knows for a company, which is often
    // several hundred names. The first ones are enough for a target stack, and
    // the full list would fill the database with rows that nobody reads.
    const technologies = technologiesOf(organization).slice(0, 25);
    if (technologies.length) {
      out.push({
        field: 'technologies',
        value: technologies.join(', '),
        source: this.name,
        sourceUrl,
        method: 'observed',
        notes: 'technologies listed by Apollo',
      });
    }
    return out;
  }

  async enrichContact(contact: ContactRecord): Promise<EnrichmentCandidate[]> {
    if (!isApolloAvailable() || !contact.companyId) return [];
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get();
    if (!company || !company.apolloOrganizationId) return [];
    const people = await searchPeopleOnApollo(company.apolloOrganizationId, [contact.jobTitle ?? ''], 5);
    const hit = people.find((person) => person.fullName.toLowerCase() === contact.fullName.toLowerCase());
    if (!hit) return [];
    const out: EnrichmentCandidate[] = [];
    if (hit.jobTitle) out.push({ field: 'jobTitle', value: hit.jobTitle, source: this.name });
    if (hit.department) out.push({ field: 'department', value: hit.department, source: this.name });
    if (hit.seniority) out.push({ field: 'seniority', value: hit.seniority, source: this.name });
    if (hit.location) out.push({ field: 'location', value: hit.location, source: this.name });
    if (hit.profileUrl) out.push({ field: 'profileUrl', value: hit.profileUrl, source: this.name });
    return out;
  }

  getAvailableFields(entityType: 'company' | 'contact'): string[] {
    return entityType === 'company'
      ? ['description', 'industry', 'subIndustry', 'headquarters', 'country', 'state', 'city', 'employeeCount',
        'revenueEstimate', 'fundingStage', 'website', 'linkedinUrl', 'technologies']
      : ['jobTitle', 'department', 'seniority', 'location', 'profileUrl'];
  }

  getProviderStatus() {
    return {
      name: this.name,
      configured: isApolloAvailable(),
      requiresKey: 'APOLLO_API_KEY',
      note: isApolloAvailable() ? 'free tier eligible access' : 'not configured - provider skipped',
    };
  }

  getUsageInformation() {
    return { name: this.name, ...usageFor(this.name) };
  }
}

// ---------------------------------------------------------------------------
// 3. Official company website
// ---------------------------------------------------------------------------

function extractTargetCustomers(text: string): string | null {
  const match = text.match(/(?:built for|designed for|trusted by|for)\s+((?:[A-Za-z0-9&.\- ]{3,40})(?:teams|companies|agencies|startups|marketers|sales teams|organizations))/i);
  if (!match || !match[1]) return null;
  return match[1].trim();
}

export interface DetectedTechnology {
  name: string;
  category: string | null;
  version: string | null;
  evidence: string | null;
  confidence: number;
  source: string;
  sourceUrl: string | null;
}

/** Pages that are allowed to publish the address of the company. */
const ADDRESS_PAGE = /\/(about|company|contact|imprint|impressum|legal|terms|privacy|footer)[a-z-]*(?:\/|$|\?)/i;

export class WebsiteProvider implements EnrichmentProvider {
  readonly name = 'company_website';
  readonly priority = 3;
  private pages: FetchedPage[] | null = null;
  private detected: DetectedTechnology[] = [];
  /** The moment the job runs out of time, when it has one. */
  private readonly deadlineAt: number | null;

  constructor(options: { deadlineAt?: number } = {}) {
    this.deadlineAt = options.deadlineAt ?? null;
  }

  /** Pages fetched during this enrichment run. */
  getPages(): FetchedPage[] {
    return this.pages ?? [];
  }

  /** Technologies detected on the public website during this run. */
  getDetectedTechnologies(): DetectedTechnology[] {
    return this.detected;
  }

  private async crawl(company: CompanyRecord): Promise<FetchedPage[]> {
    if (this.pages) return this.pages;
    if (!company.domain) {
      this.pages = [];
      return this.pages;
    }
    try {
      const result = await crawlCompanySite(company.domain, { deadlineAt: this.deadlineAt ?? undefined });
      this.pages = result.pages;
    } catch (err) {
      log.warn('website crawl failed', { domain: company.domain, err: String(err) });
      this.pages = [];
    }
    return this.pages;
  }

  async enrichCompany(company: CompanyRecord): Promise<EnrichmentCandidate[]> {
    const pages = await this.crawl(company);
    if (!pages.length) return [];
    const home = pages[0];
    const allText = pages.map((page) => page.text).join(' ');
    const out: EnrichmentCandidate[] = [];

    const description = home.metaDescription || (home.text.split(/(?<=\.)\s+/).slice(0, 2).join(' ').trim() || null);
    if (description) out.push({ field: 'description', value: description.slice(0, 600), source: this.name, sourceUrl: home.url });

    const careersLink = pages
      .flatMap((page) => page.links)
      .find((link) => /\/(careers|jobs|join[^/]*)\/?($|\?|#)/i.test(link.href));
    if (careersLink) out.push({ field: 'careersUrl', value: careersLink.href, source: this.name, sourceUrl: home.url });

    const linkedinLink = pages
      .flatMap((page) => page.links)
      .find((link) => /linkedin\.com\/company\//i.test(link.href));
    if (linkedinLink) out.push({ field: 'linkedinUrl', value: linkedinLink.href, source: this.name, sourceUrl: home.url });

    const employees = extractEmployeeHint(allText);
    if (employees) {
      out.push({ field: 'employeeCount', value: employees, source: this.name, sourceUrl: home.url, method: 'inferred', notes: 'employee count stated on the company website' });
    }

    // The company describes itself in its own words: "Copado is the #1 DevOps
    // platform for Salesforce". That is evidence of the industry, and it comes
    // with the page it was read from.
    const selfDescription = [home.title, home.metaDescription].filter(Boolean).join(' ');
    const industry = inferIndustryFromSelfDescription(selfDescription);
    if (industry) {
      out.push({
        field: 'industry',
        value: industry,
        source: this.name,
        sourceUrl: home.url,
        method: 'inferred',
        notes: 'inferred from the company self description on its own website',
      });
    }

    // A postal address published on the company pages says where the company
    // is based. Only the first address is used, so a customer city that is
    // mentioned later on the page cannot become the headquarters.
    for (const page of pages) {
      if (!ADDRESS_PAGE.test(page.url)) continue;
      const address = extractPublishedAddress(page.text);
      if (!address) continue;
      out.push({ field: 'country', value: address.country, source: this.name, sourceUrl: page.url, method: 'inferred', notes: 'country read from the address published on the company website' });
      out.push({ field: 'city', value: address.city, source: this.name, sourceUrl: page.url, method: 'inferred', notes: 'city read from the address published on the company website' });
      if (address.state) out.push({ field: 'state', value: address.state, source: this.name, sourceUrl: page.url, method: 'inferred', notes: 'state read from the address published on the company website' });
      out.push({ field: 'headquarters', value: address.city + (address.state ? ', ' + address.state : ''), source: this.name, sourceUrl: page.url, method: 'inferred', notes: 'address published on the company website' });
      break;
    }

    const customers = extractTargetCustomers(allText);
    if (customers) out.push({ field: 'targetCustomers', value: customers, source: this.name, sourceUrl: home.url, method: 'inferred' });

    const detected = detectTechnologies({ url: home.url, html: home.html, headers: {} });
    this.detected = detected.map((tech) => ({
      name: tech.name,
      category: tech.category ?? null,
      version: tech.version ?? null,
      evidence: tech.evidence ?? null,
      confidence: tech.confidence,
      source: tech.source,
      sourceUrl: home.url,
    }));
    if (detected.length) {
      out.push({
        field: 'technologies',
        value: detected.map((tech) => tech.name).join(', '),
        source: 'wappalyzer',
        sourceUrl: home.url,
        method: 'inferred',
        notes: 'detected on the public website; does not prove internal usage',
      });
    }
    return out;
  }

  async enrichContact(contact: ContactRecord): Promise<EnrichmentCandidate[]> {
    if (!contact.companyId) return [];
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get();
    if (!company) return [];
    const pages = await this.crawl(company);
    if (!pages.length) return [];
    const name = (contact.fullName ?? '').toLowerCase();
    const out: EnrichmentCandidate[] = [];
    for (const page of pages) {
      if (!page.text.toLowerCase().includes(name)) continue;
      const emailMatch = page.text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/);
      if (emailMatch) {
        out.push({ field: 'email', value: emailMatch[0].toLowerCase(), source: this.name, sourceUrl: page.url });
        break;
      }
    }
    return out;
  }

  getAvailableFields(entityType: 'company' | 'contact'): string[] {
    return entityType === 'company'
      ? ['description', 'careersUrl', 'linkedinUrl', 'employeeCount', 'targetCustomers', 'technologies',
        'industry', 'country', 'state', 'city', 'headquarters']
      : ['email'];
  }

  getProviderStatus() {
    return { name: this.name, configured: true, requiresKey: null, note: 'public company pages, robots.txt aware' };
  }

  getUsageInformation() {
    return { name: this.name, ...usageFor(this.name) };
  }
}

// ---------------------------------------------------------------------------
// 4. Public encyclopedia data
// ---------------------------------------------------------------------------

/**
 * Does this Wikipedia article describe the same company?
 *
 * The encyclopedia search returns the closest article by title, which is not
 * always the same company: a rebrand, a name change or a shared name can point
 * at a different firm. The article is only used when its own website matches
 * the company domain, or, when there is no domain to compare, when the names
 * match. A mismatch means the article is skipped rather than misattributed.
 */
export function articleMatchesCompany(
  title: string,
  infobox: Record<string, string>,
  company: { name: string; domain?: string | null; website?: string | null },
): boolean {
  const articleDomain = normalizeDomain(infobox.website || infobox.url || '');
  const companyDomain = normalizeDomain(company.domain || company.website || '');
  if (articleDomain && companyDomain) {
    return (
      articleDomain === companyDomain ||
      articleDomain.endsWith('.' + companyDomain) ||
      companyDomain.endsWith('.' + articleDomain)
    );
  }
  const articleName = normalizeCompanyName(infobox.name || title);
  const companyName = normalizeCompanyName(company.name);
  if (!articleName || !companyName) return false;
  return articleName === companyName || articleName.includes(companyName) || companyName.includes(articleName);
}
export class WikipediaProvider implements EnrichmentProvider {
  readonly name = 'wikipedia';
  readonly priority = 4;

  private async articleForName(name: string): Promise<{ title: string; infobox: Record<string, string> } | null> {
    try {
      const searchQuery = new URLSearchParams({
        action: 'query', list: 'search', srsearch: name + ' company', srlimit: '3', format: 'json', formatversion: '2',
      }).toString();
      const searchRes = await httpRequest({
        provider: 'wikipedia', operation: 'search',
        url: 'https://en.wikipedia.org/w/api.php?' + searchQuery,
        timeoutMs: 15_000, retries: 1, cacheTtlMs: 24 * 60 * 60 * 1000, respectRobots: false, minDelayMs: 150,
      });
      if (!searchRes.ok) return null;
      const title = JSON.parse(searchRes.body)?.query?.search?.[0]?.title;
      if (!title) return null;
      const articleQuery = new URLSearchParams({
        action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: title, format: 'json', formatversion: '2',
      }).toString();
      const res = await httpRequest({
        provider: 'wikipedia', operation: 'article',
        url: 'https://en.wikipedia.org/w/api.php?' + articleQuery,
        timeoutMs: 20_000, retries: 1, cacheTtlMs: 24 * 60 * 60 * 1000, respectRobots: false, minDelayMs: 150,
      });
      if (!res.ok) return null;
      const page = JSON.parse(res.body)?.query?.pages?.[0];
      const wikitext = page?.revisions?.[0]?.slots?.main?.content ?? '';
      return { title: String(title), infobox: parseInfobox(wikitext) };
    } catch {
      return null;
    }
  }

  async enrichCompany(company: CompanyRecord): Promise<EnrichmentCandidate[]> {
    const article = await this.articleForName(company.name);
    if (!article) return [];
    if (!articleMatchesCompany(article.title, article.infobox, company)) {
      log.info('wikipedia article describes another company, skipped', {
        company: company.name,
        domain: company.domain ?? null,
        article: article.title,
      });
      return [];
    }
    const infobox = article.infobox;
    const out: EnrichmentCandidate[] = [];
    if (infobox.industry) out.push({ field: 'industry', value: infobox.industry, source: this.name });
    const employees = parseEmployeeCount(infobox.num_employees || infobox.employees);
    if (employees !== null) out.push({ field: 'employeeCount', value: employees, source: this.name });
    if (infobox.location) out.push({ field: 'headquarters', value: infobox.location, source: this.name });
    if (infobox.website) out.push({ field: 'website', value: infobox.website, source: this.name });
    return out;
  }

  async enrichContact(contact: ContactRecord): Promise<EnrichmentCandidate[]> {
    return [];
  }

  getAvailableFields(entityType: 'company' | 'contact'): string[] {
    return entityType === 'company' ? ['industry', 'employeeCount', 'headquarters', 'website'] : [];
  }

  getProviderStatus() {
    return { name: this.name, configured: true, requiresKey: null, note: 'Wikipedia MediaWiki API - free, no key' };
  }

  getUsageInformation() {
    return { name: this.name, ...usageFor(this.name) };
  }
}
