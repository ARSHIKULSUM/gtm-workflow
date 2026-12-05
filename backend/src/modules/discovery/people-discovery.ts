import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../../integrations/http/client.js';
import { crawlCompanySite } from '../../integrations/website/fetcher.js';
import { extractPeopleFromHtml } from '../../integrations/website/team.js';
import { searchPeopleOnApollo, isApolloAvailable } from '../../integrations/apollo/apollo.js';
import { parseInfobox, parseKeyPeople } from '../../integrations/wikipedia/wikipedia.js';
import {
  companyMatches,
  discoverPeopleOnLinkedin,
  mapLinkedinProfileToPerson,
} from '../../integrations/apify/linkedin.js';
import { toErrorMessage } from '../../utils/errors.js';
import { getIcp } from '../icp/icp.service.js';
import { upsertContact } from '../dedupe/dedupe.js';
import { recordFieldEvidence } from '../verification/field-store.js';
import { seniorityFromTitle, departmentFromTitle } from '../../integrations/website/team.js';
import type { DiscoveredPerson } from '../../integrations/types.js';

const log = logger.child('people');

export interface PeopleReport {
  companyId: string;
  providers: string[];
  candidates: number;
  created: number;
  matched: number;
  skipped: number;
  contactIds: string[];
  titleMatches: number;
  errors: string[];
  /** Cost of the optional paid providers that were used for this run. */
  apifyRuns: { provider: string; units: number; estimatedUsd: number; actualUsd: number | null }[];
  estimatedCostUsd: number;
  actualCostUsd: number;
}

const DEFAULT_TARGET_TITLES = [
  'Founder', 'Co-Founder', 'CEO', 'Chief Executive Officer', 'Chief Revenue Officer', 'CRO',
  'VP Sales', 'VP of Sales', 'Vice President of Sales', 'Head of Sales', 'Head of Growth',
  'Head of Revenue Operations', 'RevOps', 'Chief Marketing Officer', 'CMO', 'Chief Operating Officer',
  'Chief Financial Officer', 'CFO', 'Chief Technology Officer', 'CTO',
];

function titleMatchesIcp(title: string | null, targetTitles: string[], seniorityLevels: string[]): boolean {
  if (!title) return false;
  const lower = title.toLowerCase();
  for (const target of targetTitles) {
    const needle = target.toLowerCase().trim();
    if (!needle) continue;
    if (lower.includes(needle) || needle.includes(lower)) return true;
  }
  const seniority = seniorityFromTitle(title);
  if (seniority && seniorityLevels.includes(seniority)) return true;
  return false;
}

async function wikipediaPeople(sourceUrl: string | null): Promise<DiscoveredPerson[]> {
  if (!sourceUrl || !sourceUrl.includes('wikipedia.org')) return [];
  const title = decodeURIComponent(sourceUrl.split('/wiki/')[1] ?? '').replace(/_/g, ' ');
  if (!title) return [];
  try {
    const query = new URLSearchParams({
      action: 'query',
      prop: 'revisions',
      rvprop: 'content',
      rvslots: 'main',
      titles: title,
      format: 'json',
      formatversion: '2',
    }).toString();
    const res = await httpRequest({
      provider: 'wikipedia',
      operation: 'article',
      url: 'https://en.wikipedia.org/w/api.php?' + query,
      timeoutMs: 20_000,
      retries: 1,
      cacheTtlMs: 24 * 60 * 60 * 1000,
      respectRobots: false,
      minDelayMs: 150,
    });
    if (!res.ok) return [];
    const payload = JSON.parse(res.body) as any;
    const page = payload?.query?.pages?.[0];
    const slots = page?.revisions?.[0]?.slots?.main;
    const wikitext = slots?.content ?? '';
    const infobox = parseInfobox(wikitext);
    return parseKeyPeople(infobox.key_people);
  } catch {
    return [];
  }
}

export interface PeopleDiscoveryOptions {
  companyId: string;
  icpId?: string;
  /** Optional providers that have to be requested explicitly. */
  providers?: string[];
  /** The moment the crawl has to stop, so a job cannot run past the end of its run. */
  deadlineAt?: number;
}

export async function discoverPeople(options: PeopleDiscoveryOptions): Promise<PeopleReport> {
  const company = db.select().from(schema.companies).where(eq(schema.companies.id, options.companyId)).get();
  if (!company) throw new Error('Company not found: ' + options.companyId);
  const icp = options.icpId ? getIcp(options.icpId) : undefined;
  const targetTitles = icp && (icp.targetJobTitles ?? []).length ? (icp.targetJobTitles ?? []) : DEFAULT_TARGET_TITLES;
  const seniorityLevels = icp ? (icp.seniorityLevels ?? []) : ['c_suite', 'founder', 'vp'];

  const report: PeopleReport = {
    companyId: options.companyId,
    providers: [],
    candidates: 0,
    created: 0,
    matched: 0,
    skipped: 0,
    contactIds: [],
    titleMatches: 0,
    errors: [],
    apifyRuns: [],
    estimatedCostUsd: 0,
    actualCostUsd: 0,
  };

  const candidates: DiscoveredPerson[] = [];

  // Apollo answers the people of a company by its organization id, which is
  // only known after the company was enriched.
  if (company.apolloOrganizationId && isApolloAvailable()) {
    try {
      const apolloPeople = await searchPeopleOnApollo(company.apolloOrganizationId, targetTitles, 25);
      candidates.push(...apolloPeople);
      report.providers.push('apollo');
    } catch (err) {
      log.warn('apollo people search failed', { err: String(err) });
      report.errors.push('apollo: ' + String(err));
    }
  }

  if (company.domain) {
    try {
      const crawl = await crawlCompanySite(company.domain, { maxPages: 8, deadlineAt: options.deadlineAt });
      const teamPages = crawl.pages.filter((page) => page.isTeamPage);
      const pages = teamPages.length ? teamPages : crawl.pages.slice(0, 3);
      for (const page of pages) {
        const people = extractPeopleFromHtml(page.html, page.url);
        for (const person of people) {
          candidates.push({ ...person, source: 'company_website', sourceUrl: page.url });
        }
      }
      if (candidates.length) report.providers.push('company_website');
    } catch (err) {
      log.warn('website people extraction failed', { err: String(err) });
      report.errors.push('company_website: ' + String(err));
    }
  }

  const wikiPeople = await wikipediaPeople(company.discoverySourceUrl);
  if (wikiPeople.length) {
    candidates.push(...wikiPeople);
    report.providers.push('wikipedia');
  }

  const requestedProviders = new Set(
    (options.providers ?? []).map((provider) => provider.trim().toLowerCase()).filter(Boolean),
  );

  // LinkedIn - opt-in, personal data, always stored with its own source id.
  if (requestedProviders.has('linkedin_apify')) {
    try {
      const linkedinResult = await discoverPeopleOnLinkedin({
        companyName: company.name,
        companyLinkedinUrl: company.linkedinUrl,
        targetTitles,
        location: icp?.contactLocation ?? icp?.city ?? icp?.country ?? null,
        limit: 10,
        icpId: options.icpId ?? null,
        companyId: options.companyId,
      });
      let accepted = 0;
      for (const row of linkedinResult.items) {
        if (row.currentCompany && !companyMatches(row.currentCompany, company.name)) {
          log.debug('linkedin profile does not belong to the company', {
            profile: row.linkedinUrl,
            currentCompany: row.currentCompany,
          });
          continue;
        }
        const person = mapLinkedinProfileToPerson(row);
        if (!person) continue;
        candidates.push(person);
        accepted += 1;
      }
      if (accepted) report.providers.push('linkedin_apify');
      report.apifyRuns.push({
        provider: 'linkedin_apify',
        units: accepted,
        estimatedUsd: linkedinResult.estimate.estimatedUsd,
        actualUsd: linkedinResult.actualUsd,
      });
      report.estimatedCostUsd += linkedinResult.estimate.estimatedUsd;
      report.actualCostUsd += linkedinResult.actualUsd ?? 0;
    } catch (err) {
      log.warn('linkedin people discovery failed', { err: String(err) });
      report.errors.push('linkedin_apify: ' + toErrorMessage(err));
    }
  }

  report.candidates = candidates.length;

  for (const person of candidates) {
    if (!person.fullName) continue;
    const isTarget = titleMatchesIcp(person.jobTitle, targetTitles, seniorityLevels);
    const decision = upsertContact(
      {
        fullName: person.fullName,
        email: person.email,
        profileUrl: person.profileUrl,
        companyId: options.companyId,
        jobTitle: person.jobTitle,
        location: person.location,
      },
      person.source,
    );

    if (decision.action === 'skipped') {
      report.skipped += 1;
      continue;
    }
    if (decision.action === 'created') report.created += 1;
    else report.matched += 1;

    if (!report.contactIds.includes(decision.id)) report.contactIds.push(decision.id);
    if (isTarget) report.titleMatches += 1;

    const patch: Record<string, unknown> = { lastUpdatedAt: new Date().toISOString() };
    if (person.jobTitle) patch.jobTitle = person.jobTitle;
    if (person.seniority) patch.seniority = person.seniority;
    else if (person.jobTitle) patch.seniority = seniorityFromTitle(person.jobTitle);
    if (person.department) patch.department = person.department;
    else if (person.jobTitle) patch.department = departmentFromTitle(person.jobTitle);
    if (person.profileUrl) patch.profileUrl = person.profileUrl;
    if (person.location) patch.location = person.location;
    if (person.email) {
      patch.email = person.email.toLowerCase();
      patch.emailVerificationStatus = 'unverified';
    }
    patch.currentCompany = company.name;
    patch.enrichmentStatus = person.jobTitle ? 'enriched' : 'discovered';
    db.update(schema.contacts).set(patch as never).where(eq(schema.contacts.id, decision.id)).run();

    recordFieldEvidence(
      'contact',
      decision.id,
      [
        { field: 'fullName', value: person.fullName, source: person.source, sourceUrl: person.sourceUrl },
        { field: 'jobTitle', value: person.jobTitle, source: person.source, sourceUrl: person.sourceUrl },
        { field: 'seniority', value: seniorityFromTitle(person.jobTitle), source: person.source, sourceUrl: person.sourceUrl },
        { field: 'department', value: person.department ?? departmentFromTitle(person.jobTitle), source: person.source, sourceUrl: person.sourceUrl },
        { field: 'profileUrl', value: person.profileUrl, source: person.source, sourceUrl: person.sourceUrl },
        { field: 'email', value: person.email, source: person.source, sourceUrl: person.sourceUrl },
      ].filter((c) => c.value !== null && c.value !== undefined) as never,
    );
  }

  log.info('people discovery finished', { companyId: options.companyId, created: report.created, matched: report.matched });
  return report;
}
