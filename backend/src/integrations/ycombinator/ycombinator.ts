import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeDomain } from '../../utils/domain.js';
import type { DiscoveredCompany, IcpSearchCriteria } from '../types.js';

const log = logger.child('ycombinator');

/**
 * The Y Combinator company directory.
 *
 * The directory holds more than six thousand startups. Every one of them
 * carries the website, a description, the size of the team and the tags of
 * the company, which makes it the one free source that says a company is a
 * SaaS company instead of guessing it from the name.
 *
 * The directory page hands out the credentials of the search index it uses, so
 * no key is stored here and nothing has to be paid for. The key turns over
 * every day, so it is read when it is needed and not kept for ever.
 */

const DIRECTORY_URL = 'https://www.ycombinator.com/companies';
const INDEX_NAME = 'YCCompany_production';

/** How long a read credential is kept before it is fetched again. */
const CREDENTIAL_TTL_MS = 6 * 60 * 60 * 1000;

interface SearchCredential {
  app: string;
  key: string;
}

let credential: SearchCredential | null = null;
let credentialAt = 0;

/** The countries of the directory, named the way the profile names them. */
const COUNTRY_FACETS: Record<string, string> = {
  'united states': 'United States of America',
  'united states of america': 'United States of America',
  usa: 'United States of America',
  uk: 'United Kingdom',
  'united kingdom': 'United Kingdom',
  germany: 'Germany',
  canada: 'Canada',
  india: 'India',
  france: 'France',
  netherlands: 'Netherlands',
  spain: 'Spain',
  sweden: 'Sweden',
  singapore: 'Singapore',
  australia: 'Australia',
  brazil: 'Brazil',
  israel: 'Israel',
};

/** The tags that say a company builds software. */
const SOFTWARE_TAGS = [
  'saas',
  'software',
  'developer tools',
  'devtools',
  'enterprise software',
  'cloud computing',
  'api',
  'data engineering',
  'data infrastructure',
  'analytics',
  'artificial intelligence',
  'ai',
  'machine learning',
  'productivity',
  'security',
  'automation',
  'infrastructure',
];

interface YcCompany {
  name?: string | null;
  slug?: string | null;
  website?: string | null;
  one_liner?: string | null;
  long_description?: string | null;
  team_size?: number | null;
  industries?: string[] | null;
  subindustry?: string | null;
  regions?: string[] | null;
  tags?: string[] | null;
  isHiring?: boolean | null;
  batch?: string | null;
}

/**
 * The credential of the search index, read from the directory page.
 *
 * The page publishes it for its own search. It is not a secret and it is not
 * stored anywhere else.
 */
async function fetchCredential(): Promise<SearchCredential | null> {
  if (credential && Date.now() - credentialAt < CREDENTIAL_TTL_MS) return credential;
  const res = await httpRequest({
    provider: 'ycombinator',
    operation: 'directory',
    url: DIRECTORY_URL,
    timeoutMs: 20_000,
    retries: 1,
    cacheTtlMs: 60 * 60 * 1000,
    respectRobots: true,
  });
  if (!res.ok) {
    log.warn('the YC directory did not answer', { status: res.status });
    return null;
  }
  const match = /window\.AlgoliaOpts\s*=\s*(\{[^;]+\})/.exec(res.body);
  if (!match) {
    log.warn('the YC directory carried no search credential');
    return null;
  }
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed?.app || !parsed?.key) return null;
    credential = { app: String(parsed.app), key: String(parsed.key) };
    credentialAt = Date.now();
    return credential;
  } catch {
    return null;
  }
}

/** The country of the profile, named the way the directory names it. */
function countryFacet(country: string | null | undefined): string | null {
  if (!country) return null;
  return COUNTRY_FACETS[country.trim().toLowerCase()] ?? null;
}

/** The words of the profile that a company has to carry. */
function wantedTerms(criteria: IcpSearchCriteria): string[] {
  return [...(criteria.keywords ?? []), criteria.industry, criteria.subIndustry]
    .filter((term): term is string => Boolean(term && term.trim()))
    .map((term) => term.trim().toLowerCase());
}

/** Everything the company says about itself, in one text. */
function companyText(company: YcCompany): string {
  return [company.one_liner, company.long_description, (company.tags ?? []).join(' '), company.subindustry, (company.industries ?? []).join(' ')]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * Whether the company is the kind of company the profile asks for.
 *
 * The profile names words such as "saas" and the company carries tags such as
 * "SaaS", so the words are looked for in what the company says about itself.
 */
function matchesProfile(company: YcCompany, criteria: IcpSearchCriteria): boolean {
  const employees = typeof company.team_size === 'number' ? company.team_size : null;
  if (employees !== null && employees > 0) {
    if (criteria.employeeMin !== null && criteria.employeeMin !== undefined && employees < criteria.employeeMin) return false;
    if (criteria.employeeMax !== null && criteria.employeeMax !== undefined && employees > criteria.employeeMax) return false;
  }
  const terms = wantedTerms(criteria);
  if (!terms.length) return true;
  const text = companyText(company);
  const tags = (company.tags ?? []).map((tag) => String(tag).toLowerCase());
  return terms.some((term) => text.includes(term) || tags.some((tag) => tag.includes(term)));
}

/** The industry of the company, as the profile names it. */
function industryOf(company: YcCompany, criteria: IcpSearchCriteria): string | null {
  const tags = (company.tags ?? []).map((tag) => String(tag).toLowerCase());
  const software = tags.some((tag) => SOFTWARE_TAGS.some((word) => tag.includes(word)));
  if (software && criteria.industry) return criteria.industry;
  if (company.subindustry) {
    const tail = company.subindustry.split('->').pop()?.trim();
    if (tail) return tail;
  }
  return company.industries?.[0] ?? null;
}

/** The country of the company, as the profile names it. */
function countryOf(company: YcCompany): string | null {
  const regions = company.regions ?? [];
  for (const region of regions) {
    if (region === 'United States of America') return 'United States';
    if (region !== 'Remote' && region !== 'Fully Remote' && region !== 'Partly Remote') return region;
  }
  return null;
}

/**
 * The companies of the YC directory that fit the profile.
 *
 * The directory is searched once with the filters of the profile. The hits
 * that fit are mapped onto the fields of a company: the website becomes the
 * domain, the description becomes the description and the size of the team
 * becomes the employee count.
 */
export async function searchYcCompanies(
  criteria: IcpSearchCriteria,
  limit: number,
): Promise<DiscoveredCompany[]> {
  const cred = await fetchCredential();
  if (!cred) return [];

  const facetFilters: string[] = ['industries:B2B'];
  const country = countryFacet(criteria.country);
  if (country) facetFilters.push('regions:"' + country + '"');

  const params = new URLSearchParams({
    query: '',
    // More hits than the run needs, because the filters of the profile are
    // applied to the hits and most of them do not fit.
    hitsPerPage: String(Math.min(1000, Math.max(limit * 6, 300))),
    facetFilters: JSON.stringify(facetFilters),
    attributesToRetrieve: [
      'name',
      'slug',
      'website',
      'one_liner',
      'long_description',
      'team_size',
      'industries',
      'subindustry',
      'regions',
      'tags',
      'isHiring',
      'batch',
    ].join(','),
  });
  const body = JSON.stringify({ requests: [{ indexName: INDEX_NAME, params: params.toString() }] });

  const res = await httpRequest({
    provider: 'ycombinator',
    operation: 'search',
    url: (env.YC_ALGOLIA_BASE_URL || 'https://' + cred.app.toLowerCase() + '-dsn.algolia.net') + '/1/indexes/*/queries',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-algolia-api-key': cred.key,
      'x-algolia-application-id': cred.app,
    },
    body,
    timeoutMs: 25_000,
    retries: 1,
    cacheTtlMs: 60 * 60 * 1000,
    // The index is an API, not a page of a site that asks for a robot.
    respectRobots: false,
  });
  if (!res.ok) {
    log.warn('the YC search did not answer', { status: res.status });
    return [];
  }

  let hits: YcCompany[] = [];
  try {
    const parsed = JSON.parse(res.body);
    hits = parsed?.results?.[0]?.hits ?? [];
  } catch {
    return [];
  }

  const out: DiscoveredCompany[] = [];
  const seen = new Set<string>();
  for (const hit of hits) {
    if (!matchesProfile(hit, criteria)) continue;
    const name = (hit.name ?? '').trim();
    const website = (hit.website ?? '').trim();
    const domain = normalizeDomain(website);
    if (!name || !domain) continue;
    if (seen.has(domain)) continue;
    seen.add(domain);

    const description = [hit.one_liner, hit.long_description]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(' ')
      .replace(/\.\s*\./g, '.')
      .trim();

    out.push({
      name,
      website: website || null,
      domain,
      industry: industryOf(hit, criteria),
      subIndustry: hit.subindustry ? hit.subindustry.split('->').pop()?.trim() ?? null : null,
      description: description || null,
      headquarters: countryOf(hit),
      country: countryOf(hit),
      employeeCount: typeof hit.team_size === 'number' && hit.team_size > 0 ? hit.team_size : null,
      linkedinUrl: null,
      source: 'ycombinator',
      sourceUrl: hit.slug ? 'https://www.ycombinator.com/companies/' + hit.slug : null,
      raw: {
        ycSlug: hit.slug ?? null,
        batch: hit.batch ?? null,
        tags: hit.tags ?? [],
        industries: hit.industries ?? [],
        subindustry: hit.subindustry ?? null,
        isHiring: hit.isHiring ?? null,
        oneLiner: hit.one_liner ?? null,
      },
    });
  }
  log.info('YC companies found', { hits: hits.length, matching: out.length });
  return out;
}
