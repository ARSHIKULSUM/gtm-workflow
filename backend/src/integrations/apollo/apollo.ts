import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeDomain } from '../../utils/domain.js';
import type { DiscoveredCompany, DiscoveredPerson, IcpSearchCriteria } from '../types.js';

const log = logger.child('apollo');

/**
 * The Apollo integration.
 *
 * Apollo is called through the endpoints a scope-restricted key can reach:
 * the organization search, the organization enrichment, the job postings of
 * one organization and the people of one organization. The older "mixed"
 * endpoints are not part of a free plan and answer 403, so they are not used.
 *
 * The organization id is the key of a company inside Apollo. The job postings
 * and the people of a company are only reachable by that id, so it is stored
 * on the company when it is learned.
 */

export function isApolloAvailable(): boolean {
  return Boolean(env.APOLLO_API_KEY);
}

/** Apollo allows 50 calls per minute for one endpoint. 1250 ms stays under it. */
const APOLLO_MIN_DELAY_MS = 1250;

/**
 * Whether Apollo refused the calls because the plan limit is spent.
 *
 * The free plan allows 50 calls a minute, 200 an hour and 600 a day for one
 * endpoint. When the hour is spent every call answers 429, so the run stops
 * instead of retrying against a closed door.
 */
let rateLimitedUntil: number | null = null;

/** Whether the credits of the billing cycle are spent. */
let creditsExhausted = false;

export function isApolloRateLimited(): boolean {
  return rateLimitedUntil !== null && rateLimitedUntil > Date.now();
}

/**
 * Whether the lead credits of the billing cycle are spent.
 *
 * Apollo answers 422 when the credits are gone. Nothing was looked up then,
 * so the companies are asked again when the cycle turns over.
 */
export function areApolloCreditsExhausted(): boolean {
  return creditsExhausted;
}

/** The moment the limit of the plan is expected to be over. */
export function apolloRateLimitResetsInMs(): number | null {
  if (rateLimitedUntil === null) return null;
  return Math.max(0, rateLimitedUntil - Date.now());
}

/** The organization record of Apollo, as far as the workspace uses it. */
export interface ApolloOrganization {
  id: string;
  name?: string | null;
  primary_domain?: string | null;
  website_url?: string | null;
  linkedin_url?: string | null;
  industry?: string | null;
  industries?: string[] | null;
  secondary_industries?: string[] | null;
  short_description?: string | null;
  street_address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  estimated_num_employees?: number | null;
  organization_revenue?: number | null;
  annual_revenue?: number | null;
  latest_funding_stage?: string | null;
  latest_funding_round_date?: string | null;
  total_funding?: number | null;
  founded_year?: number | null;
  technology_names?: string[] | null;
  keywords?: string[] | null;
  [key: string]: unknown;
}

/** A job posting of Apollo. */
export interface ApolloJobPosting {
  id: string;
  title: string;
  url: string;
  city: string | null;
  state: string | null;
  country: string | null;
  publishedAt: string | null;
}

async function request(
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: any }> {
  const res = await httpRequest({
    provider: 'apollo',
    operation: path,
    url: env.APOLLO_API_BASE_URL + path,
    method,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'x-api-key': env.APOLLO_API_KEY || '',
    },
    ...(body ? { body } : {}),
    timeoutMs: 25_000,
    retries: 2,
    respectRobots: false,
    minDelayMs: APOLLO_MIN_DELAY_MS,
  });
  if (!res.ok) {
    if (res.status === 429) {
      // The plan limit of the endpoint is spent. The hour window of Apollo
      // turns over on the hour, so the calls are expected to work again then.
      rateLimitedUntil = Date.now() + 55 * 60 * 1000;
      log.warn('apollo refused the call, the plan limit is spent', { path: path, status: res.status });
    } else if (res.status === 422) {
      // The credits of the billing cycle are spent. Nothing was answered, so
      // the company is not marked as known and it is asked again later.
      creditsExhausted = true;
      log.warn('apollo has no credits left for this billing cycle', { path: path, status: res.status });
    } else {
      log.warn('apollo request failed', { path: path, status: res.status });
    }
    return { status: res.status, body: null };
  }
  try {
    return { status: res.status, body: JSON.parse(res.body) };
  } catch {
    return { status: res.status, body: null };
  }
}

function firstString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function firstNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** The industry below the main one, when Apollo knows one. */
export function subIndustryOf(organization: ApolloOrganization): string | null {
  const industries = Array.isArray(organization.industries) ? organization.industries : [];
  if (industries.length > 1 && firstString(industries[1])) return firstString(industries[1]);
  const secondary = Array.isArray(organization.secondary_industries) ? organization.secondary_industries : [];
  return firstString(secondary[0]);
}

/** The place of the company, as one line. */
export function headquartersOf(organization: ApolloOrganization): string | null {
  const parts = [organization.city, organization.state, organization.country].map((part) => firstString(part));
  const place = parts.filter(Boolean).join(', ');
  return place || null;
}

/** The revenue of the company, when Apollo knows one. */
export function revenueOf(organization: ApolloOrganization): number | null {
  return firstNumber(organization.annual_revenue) ?? firstNumber(organization.organization_revenue);
}

/** The funding stage of the company, as Apollo words it. */
export function fundingStageOf(organization: ApolloOrganization): string | null {
  return firstString(organization.latest_funding_stage);
}

/** The technologies Apollo lists for the company. */
export function technologiesOf(organization: ApolloOrganization): string[] {
  const names = Array.isArray(organization.technology_names) ? organization.technology_names : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const value = firstString(name);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function toDiscoveredCompany(organization: any): DiscoveredCompany {
  const industries: string[] = Array.isArray(organization.industries) ? organization.industries : [];
  const id = firstString(organization.id);
  return {
    name: firstString(organization.name) ?? '',
    website: firstString(organization.website_url),
    domain: normalizeDomain(firstString(organization.primary_domain) ?? firstString(organization.website_url) ?? ''),
    industry: firstString(organization.industry),
    subIndustry: firstString(industries[1]),
    description: firstString(organization.short_description),
    headquarters: [organization.city, organization.state, organization.country]
      .map((part) => firstString(part))
      .filter(Boolean)
      .join(', ') || null,
    country: firstString(organization.country),
    employeeCount: firstNumber(organization.estimated_num_employees),
    linkedinUrl: firstString(organization.linkedin_url),
    source: 'apollo',
    sourceUrl: null,
    raw: {
      id,
      apolloOrganizationId: id,
      primary_domain: firstString(organization.primary_domain),
      organization_revenue: firstNumber(organization.organization_revenue),
      keywords: Array.isArray(organization.keywords) ? organization.keywords.slice(0, 40) : [],
    },
  };
}

/**
 * Search for companies.
 *
 * The employee range is sent as the "min,max" string that Apollo expects, and
 * the country as a location object. The response is in snake_case, which is
 * why the old camelCase mapping produced nothing.
 */
export async function searchCompaniesOnApollo(
  criteria: IcpSearchCriteria,
  limit: number,
): Promise<DiscoveredCompany[]> {
  if (!isApolloAvailable()) return [];
  const body: Record<string, unknown> = {
    page: 1,
    per_page: Math.min(Math.max(limit, 1), 100),
  };

  const search = [...(criteria.keywords ?? []), criteria.industry, criteria.subIndustry]
    .filter((value): value is string => Boolean(value && String(value).trim()))
    .join(' ');
  if (search) body.q_keywords = search;

  if (criteria.country) {
    const location: Record<string, string> = { country: criteria.country };
    if (criteria.state) location.state = criteria.state;
    if (criteria.city) location.city = criteria.city;
    body.organization_locations = [location];
  }

  if (criteria.employeeMin !== null && criteria.employeeMin !== undefined) {
    const min = criteria.employeeMin;
    const max = criteria.employeeMax ?? criteria.employeeMin;
    body.organization_num_employees_ranges = [min + ',' + max];
  }

  if (criteria.industry) body.organization_industries = [criteria.industry];

  const { body: data } = await request('POST', '/organizations/search', body);
  const organizations = (data && data.organizations) || [];
  return organizations.map((organization: any) => toDiscoveredCompany(organization));
}

/**
 * The full organization record of a company.
 *
 * The enrichment endpoint knows the fields the search does not answer: the
 * description, the employee count, the revenue, the funding stage and the
 * technologies. It is asked for by domain, because that is the one key every
 * company in the workspace has.
 */
export type ApolloEnrichOutcome =
  | { status: 'ok'; organization: ApolloOrganization }
  | { status: 'not_found' }
  | { status: 'credits' }
  | { status: 'rate_limited' }
  | { status: 'error' };

export async function enrichCompanyOnApollo(input: {
  domain?: string | null;
  linkedinUrl?: string | null;
  name?: string | null;
}): Promise<ApolloEnrichOutcome> {
  if (!isApolloAvailable()) return { status: 'error' };
  const params = new URLSearchParams();
  const domain = firstString(input.domain);
  const linkedinUrl = firstString(input.linkedinUrl);
  if (domain) params.set('domain', domain);
  else if (linkedinUrl) params.set('linkedin_url', linkedinUrl);
  else {
    const name = firstString(input.name);
    if (!name) return { status: 'error' };
    params.set('name', name);
  }
  if (!params.toString()) return { status: 'error' };

  const { status, body } = await request('GET', '/organizations/enrich?' + params.toString());
  if (status === 404) return { status: 'not_found' };
  if (status === 422) return { status: 'credits' };
  if (status === 429) return { status: 'rate_limited' };
  if (status !== 200) return { status: 'error' };

  const organization = body && (body.organization ?? body.data ?? body);
  if (!organization || typeof organization !== 'object') return { status: 'not_found' };
  if (!firstString((organization as ApolloOrganization).id)) return { status: 'not_found' };
  return { status: 'ok', organization: organization as ApolloOrganization };
}

/**
 * The job postings of one organization.
 *
 * Apollo keeps the postings of a company, so a hiring signal can point at the
 * real job page instead of at a job board that may have removed it.
 */
export async function getApolloJobPostings(organizationId: string): Promise<ApolloJobPosting[]> {
  if (!isApolloAvailable() || !organizationId) return [];
  const { body: data } = await request('GET', '/organizations/' + encodeURIComponent(organizationId) + '/job_postings');
  const postings = (data && data.organization_job_postings) || [];
  const out: ApolloJobPosting[] = [];
  for (const posting of postings) {
    const title = firstString(posting.title);
    const url = firstString(posting.url);
    if (!title || !url) continue;
    out.push({
      id: firstString(posting.id) ?? '',
      title,
      url,
      city: firstString(posting.city),
      state: firstString(posting.state),
      country: firstString(posting.country),
      publishedAt: firstString(posting.posted_at) ?? firstString(posting.last_seen_at),
    });
  }
  return out;
}

/**
 * The people of one organization.
 *
 * The endpoint is reachable with a free key, but it answers with no people
 * unless the plan carries them, so it is a no-op for most accounts. The
 * website crawl stays the source that produces contacts.
 */
export async function searchPeopleOnApollo(
  organizationId: string,
  titles: string[],
  limit: number,
): Promise<DiscoveredPerson[]> {
  if (!isApolloAvailable() || !organizationId) return [];
  const params = new URLSearchParams({
    organization_id: organizationId,
    page: '1',
    per_page: String(Math.min(Math.max(limit, 1), 100)),
  });
  const { body: data } = await request('GET', '/mixed_people/organization_top_people?' + params.toString());
  const people = (data && data.people) || [];
  return people
    .map((person: any) => {
      const emails = Array.isArray(person.organization_emails) ? person.organization_emails : [];
      return {
        fullName: firstString(person.name) ?? '',
        jobTitle: firstString(person.title),
        department: firstString(person.departments?.[0]),
        seniority: firstString(person.seniority),
        email: firstString(person.email) ?? firstString(emails[0]),
        phone: null,
        profileUrl: firstString(person.linkedin_url),
        location: [person.city, person.state, person.country]
          .map((part) => firstString(part))
          .filter(Boolean)
          .join(', ') || null,
        source: 'apollo',
        sourceUrl: person.id ? 'https://app.apollo.io/people/' + person.id : null,
      };
    })
    .filter((person: DiscoveredPerson) => person.fullName)
    .filter((person: DiscoveredPerson) => {
      if (!titles.length) return true;
      const title = (person.jobTitle ?? '').toLowerCase();
      return titles.some((wanted) => title.includes(wanted.toLowerCase().trim()));
    });
}
