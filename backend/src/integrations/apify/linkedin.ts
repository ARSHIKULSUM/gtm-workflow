import { env } from '../../config/env.js';
import { normalizeDomain } from '../../utils/domain.js';
import { countryNameFromCode } from '../../utils/country.js';
import { logger } from '../../utils/logger.js';
import { IntegrationError } from '../../utils/errors.js';
import { apifyClient, type ApifyClient } from './client.js';
import { estimateLinkedinCost, markRunStarted, reserveBudget, settleRun, type CostEstimate } from './budget.js';
import { APIFY_SOURCE_LINKEDIN, type LinkedInActorInput, type LinkedInCompanyRow, type LinkedInProfileRow } from './types.js';
import type { DiscoveredCompany, DiscoveredPerson, IcpSearchCriteria } from '../types.js';

const log = logger.child('apify-linkedin');

export const LINKEDIN_PROVIDER_ID = APIFY_SOURCE_LINKEDIN;

/**
 * LinkedIn is opt-in twice: the operator has to enable it in the environment
 * and the request has to ask for it. It is never part of the default
 * provider chain and it is always labelled with its own source id.
 */
export function isLinkedinEnabled(): boolean {
  return Boolean(env.APIFY_TOKEN) && env.APIFY_LINKEDIN_ENABLED;
}

export function linkedinProfileFields(): string[] {
  return env.APIFY_LINKEDIN_PROFILE_FIELDS.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** Extra sections are billed as one additional request each. */
function extraSectionCount(): number {
  return Math.max(0, linkedinProfileFields().length);
}

const COMPANY_STOP_WORDS = new Set([
  'inc', 'inc.', 'llc', 'ltd', 'ltd.', 'limited', 'corp', 'corp.', 'corporation', 'gmbh',
  'ag', 'sa', 'sas', 'bv', 'plc', 'co', 'co.', 'company', 'group', 'holdings', 'technologies',
]);

function companyTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !COMPANY_STOP_WORDS.has(token));
}

/** True when a LinkedIn profile plausibly belongs to the company we searched. */
export function companyMatches(currentCompany: string | null | undefined, expected: string): boolean {
  if (!currentCompany) return true;
  const actual = companyTokens(currentCompany);
  const target = companyTokens(expected);
  if (!actual.length || !target.length) return true;
  return actual.some((token) => target.includes(token));
}

export interface LinkedinCompanyPlan {
  input: LinkedInActorInput;
  terms: string[];
  estimate: CostEstimate;
  units: number;
}

/** ICP profile -> LinkedIn company search. */
export function buildLinkedinCompanyPlan(criteria: IcpSearchCriteria, count: number): LinkedinCompanyPlan {
  const raw = [...(criteria.keywords ?? []), criteria.subIndustry, criteria.industry].filter(
    (value): value is string => Boolean(value && value.trim()),
  );
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const value of raw) {
    const term = value.trim().replace(/\s+/g, ' ');
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length >= 3) break;
  }
  if (!terms.length) {
    throw new IntegrationError({
      provider: LINKEDIN_PROVIDER_ID,
      message: 'LinkedIn company discovery needs at least one keyword or an industry on the ICP profile',
      retryable: false,
    });
  }

  const perTerm = Math.max(1, Math.min(env.APIFY_MAX_PROFILES_PER_RUN, Math.ceil(Math.max(1, count) / terms.length)));
  const units = Math.min(env.APIFY_MAX_PROFILES_PER_RUN, perTerm * terms.length);
  const estimate = estimateLinkedinCost(units, { extraSections: extraSectionCount() });

  return {
    input: { action: 'get-companies', keywords: terms, limit: perTerm },
    terms,
    estimate,
    units,
  };
}

export interface LinkedinPeoplePlan {
  input: LinkedInActorInput;
  titles: string[];
  estimate: CostEstimate;
  units: number;
}

/** Company + ICP target roles -> LinkedIn people search. */
export function buildLinkedinPeoplePlan(
  options: { companyName: string; companyLinkedinUrl?: string | null; targetTitles: string[]; location?: string | null },
  limit: number,
): LinkedinPeoplePlan {
  const titles = options.targetTitles
    .map((title) => title.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (!titles.length) {
    throw new IntegrationError({
      provider: LINKEDIN_PROVIDER_ID,
      message: 'LinkedIn people discovery needs at least one target job title',
      retryable: false,
    });
  }

  const perTitle = Math.max(1, Math.min(env.APIFY_MAX_PROFILES_PER_RUN, Math.ceil(Math.max(1, limit) / titles.length)));
  const units = Math.min(env.APIFY_MAX_PROFILES_PER_RUN, perTitle * titles.length);
  const estimate = estimateLinkedinCost(units, { extraSections: extraSectionCount() });

  const input: LinkedInActorInput = {
    action: 'get-profiles',
    keywords: titles,
    limit: perTitle,
    company: options.companyLinkedinUrl ?? options.companyName,
    location: options.location ? [options.location] : undefined,
    profileFields: linkedinProfileFields(),
  };

  return { input, titles, estimate, units };
}

/** Map one LinkedIn company row onto the internal company shape. */
export function mapLinkedinCompanyToCompany(row: LinkedInCompanyRow): DiscoveredCompany | null {
  if (row.status && row.status !== 'FOUND') return null;
  const name = (row.name ?? '').trim();
  if (!name) return null;
  const website = row.websiteUrl?.trim() || null;
  const domain = website ? normalizeDomain(website) : null;
  const range = row.employeeCountRange;
  const employeeCount =
    typeof row.employeeCount === 'number'
      ? row.employeeCount
      : range && typeof range.start === 'number' && typeof range.end === 'number'
        ? Math.round((range.start + range.end) / 2)
        : null;

  return {
    name,
    website,
    domain: domain && domain.includes('.') ? domain : null,
    industry: row.industry?.trim() || null,
    subIndustry: null,
    description: row.description?.trim() || row.tagline?.trim() || null,
    headquarters:
      [row.headquarter?.city, row.headquarter?.geographicArea].filter(Boolean).join(', ') || null,
    country:
      countryNameFromCode(row.headquarter?.country) ?? row.headquarter?.geographicArea?.trim() ?? null,
    employeeCount,
    linkedinUrl: row.linkedinUrl?.trim() ?? null,
    source: LINKEDIN_PROVIDER_ID,
    sourceUrl: row.linkedinUrl?.trim() ?? null,
    raw: row as unknown as Record<string, unknown>,
  };
}

function firstValue(value: string | string[] | null | undefined): string | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    const first = value.find((item) => typeof item === 'string' && item.includes('@'));
    return first?.trim() || null;
  }
  return value.includes('@') ? value.trim() : null;
}

/** Map one LinkedIn profile row onto the internal person shape. */
export function mapLinkedinProfileToPerson(row: LinkedInProfileRow): DiscoveredPerson | null {
  if (row.status && row.status !== 'FOUND') return null;
  const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
  if (!fullName) return null;
  const email = firstValue(row.contactInfo?.email ?? null);
  return {
    fullName,
    jobTitle: row.currentTitle?.trim() || null,
    department: null,
    seniority: null,
    email,
    phone: firstValue(row.contactInfo?.phones ?? null),
    profileUrl: row.linkedinUrl?.trim() ?? row.contactInfo?.profileUrl?.trim() ?? null,
    location: row.location?.trim() || null,
    source: LINKEDIN_PROVIDER_ID,
    sourceUrl: row.linkedinUrl?.trim() ?? null,
  };
}

export interface LinkedinRunResult<T> {
  items: T[];
  estimate: CostEstimate;
  runId: string | null;
  apifyRunId: string | null;
  datasetId: string | null;
  actualUsd: number | null;
}

async function runActor<T>(
  client: ApifyClient,
  plan: { input: LinkedInActorInput; estimate: CostEstimate },
  meta: { purpose: string; icpId?: string | null; companyId?: string | null },
): Promise<LinkedinRunResult<T>> {
  const reservation = reserveBudget(plan.estimate, {
    purpose: meta.purpose,
    input: plan.input as unknown as Record<string, unknown>,
    icpId: meta.icpId ?? null,
    companyId: meta.companyId ?? null,
  });

  try {
    const started = await client.startRun(env.APIFY_LINKEDIN_ACTOR, plan.input as unknown as Record<string, unknown>, {
      maxTotalChargeUsd: reservation.maxTotalChargeUsd,
    });
    markRunStarted(reservation.rowId, started.id, started.defaultDatasetId ?? null);

    const finished = await client.waitForRun(started.id);
    if (finished.status !== 'SUCCEEDED') {
      settleRun(reservation.rowId, {
        status: 'failed',
        error: finished.error?.message ?? ('run ended with status ' + finished.status),
        datasetId: finished.defaultDatasetId ?? null,
      });
      throw new IntegrationError({
        provider: LINKEDIN_PROVIDER_ID,
        message: 'LinkedIn run failed: ' + (finished.error?.message ?? finished.status),
        retryable: true,
      });
    }

    const datasetId = finished.defaultDatasetId ?? started.defaultDatasetId ?? null;
    const items: T[] = [];
    if (datasetId) {
      const page = await client.getDatasetItems(datasetId, { limit: plan.estimate.units * 2 + 10 });
      for (const item of page.items) items.push(item as unknown as T);
    }

    const reported = typeof finished.usageTotalUsd === 'number' ? finished.usageTotalUsd : 0;
    const actualUsd = Math.max(reported, plan.estimate.estimatedUsd);
    settleRun(reservation.rowId, {
      status: 'succeeded',
      actualUsd,
      actualUnits: items.length,
      datasetId,
      summary: { items: items.length },
    });

    return {
      items,
      estimate: plan.estimate,
      runId: reservation.rowId,
      apifyRunId: finished.id,
      datasetId,
      actualUsd,
    };
  } catch (err) {
    settleRun(reservation.rowId, { status: 'failed', error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

export async function discoverCompaniesOnLinkedin(
  criteria: IcpSearchCriteria,
  options: { count?: number; icpId?: string | null; client?: ApifyClient } = {},
): Promise<LinkedinRunResult<LinkedInCompanyRow>> {
  if (!isLinkedinEnabled()) {
    throw new IntegrationError({
      provider: LINKEDIN_PROVIDER_ID,
      message: 'LinkedIn discovery is opt-in. Set APIFY_LINKEDIN_ENABLED=true to allow it.',
      retryable: false,
    });
  }
  const client = options.client ?? apifyClient();
  const plan = buildLinkedinCompanyPlan(criteria, options.count ?? 20);
  const result = await runActor<LinkedInCompanyRow>(client, plan, {
    purpose: 'company_discovery',
    icpId: options.icpId ?? null,
  });
  log.info('linkedin company discovery finished', { items: result.items.length, actualUsd: result.actualUsd });
  return result;
}

export async function discoverPeopleOnLinkedin(
  options: {
    companyName: string;
    companyLinkedinUrl?: string | null;
    targetTitles: string[];
    location?: string | null;
    limit?: number;
    icpId?: string | null;
    companyId?: string | null;
    client?: ApifyClient;
  },
): Promise<LinkedinRunResult<LinkedInProfileRow>> {
  if (!isLinkedinEnabled()) {
    throw new IntegrationError({
      provider: LINKEDIN_PROVIDER_ID,
      message: 'LinkedIn discovery is opt-in. Set APIFY_LINKEDIN_ENABLED=true to allow it.',
      retryable: false,
    });
  }
  const client = options.client ?? apifyClient();
  const plan = buildLinkedinPeoplePlan(
    {
      companyName: options.companyName,
      companyLinkedinUrl: options.companyLinkedinUrl,
      targetTitles: options.targetTitles,
      location: options.location ?? null,
    },
    options.limit ?? 10,
  );
  const result = await runActor<LinkedInProfileRow>(client, plan, {
    purpose: 'people_discovery',
    icpId: options.icpId ?? null,
    companyId: options.companyId ?? null,
  });
  log.info('linkedin people discovery finished', { items: result.items.length, actualUsd: result.actualUsd });
  return result;
}
