import { and, eq, ne } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { logger } from '../../utils/logger.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { normalizeDomain } from '../../utils/domain.js';
import { searchCompaniesOnApollo, isApolloAvailable } from '../../integrations/apollo/apollo.js';
import { searchYcCompanies } from '../../integrations/ycombinator/ycombinator.js';
import { discoverCompaniesOnWikidata } from '../../integrations/wikidata/wikidata.js';
import { discoverCompaniesOnWikipedia } from '../../integrations/wikipedia/wikipedia.js';
import { discoverCompaniesOnJobBoards } from '../../integrations/jobboards/index.js';
import type { JobBoardHiringSignal } from '../../integrations/jobboards/types.js';
import { recordHiringSignal as recordCompanyHiringSignal } from '../signals/hiring.js';
import { discoverCompaniesOnGoogleMaps } from '../../integrations/apify/maps.js';
import { discoverCompaniesOnLinkedin, mapLinkedinCompanyToCompany } from '../../integrations/apify/linkedin.js';
import { toErrorMessage } from '../../utils/errors.js';
import { getIcp, toSearchCriteria } from '../icp/icp.service.js';
import { upsertCompany } from '../dedupe/dedupe.js';
import { recordFieldEvidence } from '../verification/field-store.js';
import type { DiscoveredCompany } from '../../integrations/types.js';

const log = logger.child('discovery');

export interface DiscoveryReport {
  icpId: string;
  requested: number;
  providers: string[];
  rawResults: number;
  created: number;
  matched: number;
  skipped: number;
  companyIds: string[];
  incomplete: number;
  errors: string[];
  /** Cost of the optional paid providers that were used for this run. */
  apifyRuns: { provider: string; units: number; estimatedUsd: number; actualUsd: number | null }[];
  estimatedCostUsd: number;
  actualCostUsd: number;
  /** What the free job boards contributed. */
  jobBoards?: { postings: number; companies: number; withDomain: number; revenueCompanies: number; boards: string[] };
  /** Why candidates did not reach the workspace. This is what the ICP filtered. */
  skips?: {
    excludedByRule: number;
    outsideEmployeeRange: number;
    withoutDomain: number;
    alreadyKnown: number;
  };
}

function matchesExclusions(company: DiscoveredCompany, excludedIndustries: string[], excludedTypes: string[]): boolean {
  const haystack = [company.name, company.industry, company.subIndustry, company.description].filter(Boolean).join(' ').toLowerCase();
  for (const term of [...excludedIndustries, ...excludedTypes]) {
    const needle = term.toLowerCase().trim();
    if (needle && haystack.includes(needle)) {
      log.debug('company excluded by ICP rule', { name: company.name, term });
      return true;
    }
  }
  return false;
}

function withinEmployeeRange(company: DiscoveredCompany, min: number | null | undefined, max: number | null | undefined): boolean {
  if (company.employeeCount === null || company.employeeCount === undefined) return true;
  if (min !== null && min !== undefined && company.employeeCount < min) return false;
  if (max !== null && max !== undefined && company.employeeCount > max) return false;
  return true;
}

/**
 * The largest team a company of this profile can have.
 *
 * A number above this came from a page that counted something else, such as
 * the customers of a company, and it is replaced as soon as a source that
 * measured the team gives a number of people.
 */
const LARGEST_TEAM = 50_000;

/**
 * The fields a source fills in when the row does not carry them yet.
 *
 * A field that is already there is kept, because the source that measured it
 * is the one that says so. The one exception is a team that no company of
 * this size can have: it is a count of something else and is replaced.
 */
function mergeCompanyFields(companyId: string, company: DiscoveredCompany): void {
  const row = db.select().from(schema.companies).where(eq(schema.companies.id, companyId)).get();
  if (!row) return;
  const current = row as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = { lastUpdatedAt: new Date().toISOString() };

  const carry = (field: string, value: unknown): void => {
    if (value === null || value === undefined) return;
    const held = current[field];
    if (held === null || held === undefined || held === '') {
      patch[field] = value;
      return;
    }
    if (
      field === 'employeeCount' &&
      typeof held === 'number' &&
      held > LARGEST_TEAM &&
      typeof value === 'number' &&
      value > 0 &&
      value <= LARGEST_TEAM
    ) {
      patch[field] = value;
    }
  };

  carry('industry', company.industry);
  carry('subIndustry', company.subIndustry);
  carry('description', company.description);
  carry('headquarters', company.headquarters);
  carry('city', company.city);
  carry('state', company.state);
  carry('country', company.country);
  carry('companyStatus', company.companyStatus);
  carry('notes', company.notes);
  carry('linkedinUrl', company.linkedinUrl);
  carry('employeeCount', company.employeeCount);

  db.update(schema.companies).set(patch).where(eq(schema.companies.id, companyId)).run();
}

function dedupeRaw(results: DiscoveredCompany[]): DiscoveredCompany[] {
  const byKey = new Map<string, DiscoveredCompany>();
  for (const company of results) {
    const domain = normalizeDomain(company.domain || company.website || '');
    const key = domain || normalizeCompanyName(company.name);
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, company);
      continue;
    }
    // Merge complementary fields from the duplicate result.
    const merged: DiscoveredCompany = { ...existing };
    for (const field of ['website', 'domain', 'industry', 'subIndustry', 'description', 'headquarters', 'country', 'city', 'state', 'companyStatus', 'notes', 'employeeCount', 'linkedinUrl'] as const) {
      if (!merged[field] && company[field]) (merged as any)[field] = company[field];
    }
    if (!merged.sourceUrl && company.sourceUrl) merged.sourceUrl = company.sourceUrl;
    byKey.set(key, merged);
  }
  return [...byKey.values()];
}

/**
 * The hiring signal of a company that opens a revenue-facing role.
 *
 * The signal is kept with the posting that produced it, so a reviewer can
 * open it. A posting that was already stored for the company is not counted
 * twice.
 */
function recordHiringSignal(
  companyId: string,
  companyName: string,
  signals: JobBoardHiringSignal[],
  icp: { departments?: string[] | null; targetJobTitles?: string[] | null; technologies?: string[] | null },
): void {
  const signal = signals.find(
    (candidate) => normalizeCompanyName(candidate.companyName) === normalizeCompanyName(companyName),
  );
  if (!signal) return;
  const jobs = signal.roles
    .filter((role) => role.title && role.url)
    .map((role) => ({ title: role.title, url: role.url, publishedAt: role.publishedAt }));
  recordCompanyHiringSignal(companyId, companyName, jobs, icp, signal.source);
}
/**
 * How well a candidate fits the ICP.
 *
 * A company that is hiring a revenue role now comes first, because that is
 * what the ICP is about. A company that an encyclopedia describes comes
 * after it: it is worth having, but it is not evidence that the company is
 * growing.
 */
function candidateScore(company: DiscoveredCompany): number {
  let score = 0;
  const details = (company.raw ?? {}) as Record<string, unknown>;
  const revenueRoles = Array.isArray(details.revenueRoles) ? (details.revenueRoles as string[]) : [];
  if (revenueRoles.length) score += 10;
  if (company.source.startsWith('job_board')) score += 6;
  if (company.employeeCount) score += 2;
  if (company.industry) score += 1;
  // A company of the YC directory is a startup that says what it is, so it
  // comes before a company that was only named by a job posting.
  if (company.source === 'ycombinator') score += 4;
  return score;
}

export interface CompanyDiscoveryOptions {
  icpId: string;
  count: number;
  /**
   * Optional providers that have to be requested explicitly. Paid providers are
   * never part of the default chain.
   */
  providers?: string[];
}

export async function discoverCompanies(options: CompanyDiscoveryOptions): Promise<DiscoveryReport> {
  const icp = getIcp(options.icpId);
  if (!icp) throw new Error('ICP profile not found: ' + options.icpId);
  const criteria = toSearchCriteria(icp);
  const report: DiscoveryReport = {
    icpId: options.icpId,
    requested: options.count,
    providers: [],
    rawResults: 0,
    created: 0,
    matched: 0,
    skipped: 0,
    companyIds: [],
    incomplete: 0,
    errors: [],
    apifyRuns: [],
    estimatedCostUsd: 0,
    actualCostUsd: 0,
  };

  const raw: DiscoveredCompany[] = [];
  const skips = { excludedByRule: 0, outsideEmployeeRange: 0, withoutDomain: 0, alreadyKnown: 0 };

  if (isApolloAvailable()) {
    try {
      const apolloResults = await searchCompaniesOnApollo(criteria, options.count);
      raw.push(...apolloResults);
      report.providers.push('apollo');
    } catch (err) {
      log.warn('apollo discovery failed', { err: String(err) });
      report.errors.push('apollo: ' + String(err));
    }
  }

  // The YC directory: thousands of startups that say what they are.
  try {
    const ycResults = await searchYcCompanies(criteria, options.count);
    raw.push(...ycResults);
    if (ycResults.length) report.providers.push('ycombinator');
  } catch (err) {
    log.warn('ycombinator discovery failed', { err: String(err) });
    report.errors.push('ycombinator: ' + String(err));
  }

  try {
    const wikidataResults = await discoverCompaniesOnWikidata(criteria, options.count);
    raw.push(...wikidataResults);
    if (wikidataResults.length) report.providers.push('wikidata');
  } catch (err) {
    log.warn('wikidata discovery failed', { err: String(err) });
    report.errors.push('wikidata: ' + String(err));
  }

  try {
    const wikipediaResults = await discoverCompaniesOnWikipedia(criteria, options.count);
    raw.push(...wikipediaResults);
    if (wikipediaResults.length) report.providers.push('wikipedia');
  } catch (err) {
    log.warn('wikipedia discovery failed', { err: String(err) });
    report.errors.push('wikipedia: ' + String(err));
  }

  // Free job boards: companies that are hiring now. Every board needs no key
  // and every posting names the company that hires.
  let hiringSignals: JobBoardHiringSignal[] = [];
  try {
    const boardResult = await discoverCompaniesOnJobBoards(criteria, options.count);
    raw.push(...boardResult.companies);
    hiringSignals = boardResult.hiringSignals;
    if (boardResult.companies.length) report.providers.push('job_boards');
    report.jobBoards = boardResult.stats;
  } catch (err) {
    log.warn('job board discovery failed', { err: String(err) });
    report.errors.push('job_boards: ' + String(err));
  }

  const requestedProviders = new Set(
    (options.providers ?? []).map((provider) => provider.trim().toLowerCase()).filter(Boolean),
  );

  // Google Maps - optional, paid per place, never part of the default chain.
  if (requestedProviders.has('google_maps_apify')) {
    try {
      const mapsResult = await discoverCompaniesOnGoogleMaps(criteria, {
        count: options.count,
        icpId: options.icpId,
      });
      raw.push(...mapsResult.companies);
      if (mapsResult.companies.length) report.providers.push('google_maps_apify');
      report.apifyRuns.push({
        provider: 'google_maps_apify',
        units: mapsResult.units,
        estimatedUsd: mapsResult.estimate.estimatedUsd,
        actualUsd: mapsResult.actualUsd,
      });
      report.estimatedCostUsd += mapsResult.estimate.estimatedUsd;
      report.actualCostUsd += mapsResult.actualUsd ?? 0;
    } catch (err) {
      log.warn('google maps discovery failed', { err: String(err) });
      report.errors.push('google_maps_apify: ' + toErrorMessage(err));
    }
  }

  // LinkedIn - opt-in twice and always labelled with its own source id.
  if (requestedProviders.has('linkedin_apify')) {
    try {
      const linkedinResult = await discoverCompaniesOnLinkedin(criteria, {
        count: options.count,
        icpId: options.icpId,
      });
      let mapped = 0;
      for (const row of linkedinResult.items) {
        const company = mapLinkedinCompanyToCompany(row);
        if (company) {
          raw.push(company);
          mapped += 1;
        }
      }
      if (mapped) report.providers.push('linkedin_apify');
      report.apifyRuns.push({
        provider: 'linkedin_apify',
        units: linkedinResult.items.length,
        estimatedUsd: linkedinResult.estimate.estimatedUsd,
        actualUsd: linkedinResult.actualUsd,
      });
      report.estimatedCostUsd += linkedinResult.estimate.estimatedUsd;
      report.actualCostUsd += linkedinResult.actualUsd ?? 0;
    } catch (err) {
      log.warn('linkedin discovery failed', { err: String(err) });
      report.errors.push('linkedin_apify: ' + toErrorMessage(err));
    }
  }

  report.rawResults = raw.length;
  report.skips = skips;
  // The limit of the run is applied after this, so the candidates are ranked
  // first: the run keeps the companies that fit the ICP best.
  raw.sort((a, b) => candidateScore(b) - candidateScore(a));
  const unique = dedupeRaw(raw);

  for (const company of unique) {
    if (report.companyIds.length >= options.count) break;
    if (matchesExclusions(company, icp.excludedIndustries ?? [], icp.excludedCompanyTypes ?? [])) {
      report.skipped += 1;
      skips.excludedByRule += 1;
      continue;
    }
    if (!withinEmployeeRange(company, icp.employeeMin, icp.employeeMax)) {
      report.skipped += 1;
      skips.outsideEmployeeRange += 1;
      continue;
    }
    if (!company.domain && !company.linkedinUrl) {
      report.skipped += 1;
      skips.withoutDomain += 1;
      log.debug('skipping company without a domain or a company page', { name: company.name });
      continue;
    }

    const decision = upsertCompany(
      {
        name: company.name,
        domain: company.domain,
        website: company.website,
        country: company.country,
        linkedinUrl: company.linkedinUrl,
      },
      company.source,
    );
    if (decision.action === 'created') {
      report.created += 1;
      report.companyIds.push(decision.id);
      mergeCompanyFields(decision.id, company);
      recordFieldEvidence(
        'company',
        decision.id,
        [
          { field: 'name', value: company.name, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'domain', value: company.domain, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'website', value: company.website, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'industry', value: company.industry, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'description', value: company.description, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'employeeCount', value: company.employeeCount, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'headquarters', value: company.headquarters, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'city', value: company.city ?? null, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'state', value: company.state ?? null, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'companyStatus', value: company.companyStatus ?? null, source: company.source, sourceUrl: company.sourceUrl },
        ].filter((c) => c.value !== null && c.value !== undefined) as never,
      );
    } else if (decision.action === 'matched') {
      report.matched += 1;
      report.companyIds.push(decision.id);
      // A company that is already known can still learn something new: the
      // directory names the city, the state and the stage of a company that
      // was only known by its name before.
      mergeCompanyFields(decision.id, company);
      recordFieldEvidence(
        'company',
        decision.id,
        [
          { field: 'name', value: company.name, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'domain', value: company.domain, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'website', value: company.website, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'industry', value: company.industry, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'description', value: company.description, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'employeeCount', value: company.employeeCount, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'headquarters', value: company.headquarters, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'city', value: company.city ?? null, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'state', value: company.state ?? null, source: company.source, sourceUrl: company.sourceUrl },
          { field: 'companyStatus', value: company.companyStatus ?? null, source: company.source, sourceUrl: company.sourceUrl },
        ].filter((c) => c.value !== null && c.value !== undefined) as never,
      );
    } else {
      report.skipped += 1;
      skips.alreadyKnown += 1;
    }
    if (decision.action !== 'skipped') {
      recordHiringSignal(decision.id, company.name, hiringSignals, icp);
    }
  }

  for (const companyId of report.companyIds) {
    const row = db.select().from(schema.companies).where(eq(schema.companies.id, companyId)).get();
    if (!row) continue;
    const missing = !row.industry || !row.employeeCount || !row.description;
    if (missing) {
      db.update(schema.companies)
        .set({ enrichmentStatus: 'needs_enrichment', lastUpdatedAt: new Date().toISOString() })
        .where(eq(schema.companies.id, companyId))
        .run();
      report.incomplete += 1;
    }
  }

  log.info('company discovery finished', report as unknown as Record<string, unknown>);
  return report;
}

