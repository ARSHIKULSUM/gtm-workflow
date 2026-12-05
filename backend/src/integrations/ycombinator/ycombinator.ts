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

/**
 * The search index hands out a thousand records per query and no page beyond
 * that, so the directory is read in one query per industry it knows. Sixteen
 * queries cover every company of the directory.
 */
const RECORDS_PER_QUERY = 1000;

/** The largest team the directory reports. A bigger number is not a team. */
const LARGEST_TEAM = 50_000;

interface SearchCredential {
  app: string;
  key: string;
}

let credential: SearchCredential | null = null;
let credentialAt = 0;

interface YcCompany {
  id?: number | null;
  objectID?: string | null;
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
  stage?: string | null;
  status?: string | null;
  all_locations?: string | null;
}

/** The countries of the directory, named the way the profile names them. */
const COUNTRY_FACETS: Record<string, string> = {
  'united states': 'United States of America',
  'united states of america': 'United States of America',
  usa: 'United States of America',
  'uk': 'United Kingdom',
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

/** The tags that say a company sells software as a service. */
const SAAS_TAGS = ['saas', 'software as a service', 'subscription', 'b2b software', 'enterprise software'];

/** The words that say a company sells software as a service. */
const SAAS_WORDS = /\b(saas|software as a service|subscription|subscription-based|recurring revenue|recurring)\b/i;

/** The words that say a company builds software. */
const SOFTWARE_WORDS =
  /\b(software|saas|platform|api|devops|developer|cloud|automation|dashboard|integration|workflow|toolkit|app)\b/i;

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

/** Everything the company says about itself, in one text. */
function companyText(company: YcCompany): string {
  return [company.one_liner, company.long_description, (company.tags ?? []).join(' '), company.subindustry, (company.industries ?? []).join(' ')]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** The tags of the company, in lower case. */
function tagsOf(company: YcCompany): string[] {
  return (company.tags ?? []).map((tag) => String(tag).toLowerCase());
}

/** Whether the company says that it builds software. */
function buildsSoftware(company: YcCompany): boolean {
  const tags = tagsOf(company);
  if (tags.some((tag) => SOFTWARE_TAGS.some((word) => tag.includes(word)))) return true;
  return SOFTWARE_WORDS.test([company.one_liner, company.long_description].filter(Boolean).join(' '));
}

/** Whether the company says that it sells software as a service. */
function sellsSaas(company: YcCompany): boolean {
  const tags = tagsOf(company);
  if (tags.some((tag) => SAAS_TAGS.some((word) => tag.includes(word)))) return true;
  return SAAS_WORDS.test([company.one_liner, company.long_description].filter(Boolean).join(' '));
}

/**
 * The place of the company, read from the one line the directory gives.
 *
 * The line looks like "San Francisco, CA, USA; Remote": the first part is the
 * address, the rest says where the team works from.
 */
export function parseLocation(allLocations: string | null | undefined): {
  city: string | null;
  state: string | null;
  country: string | null;
} {
  if (!allLocations) return { city: null, state: null, country: null };
  const first = allLocations.split(';')[0]?.trim() ?? '';
  if (!first) return { city: null, state: null, country: null };
  const unitedStates = /^(.*?),\s*([A-Z]{2}),\s*(?:USA|U\.S\.A\.|US|United States(?: of America)?)$/.exec(first);
  if (unitedStates) {
    return { city: unitedStates[1].trim() || null, state: unitedStates[2].trim().toUpperCase(), country: 'United States' };
  }
  const statesOnly = /^(.*?),\s*(?:USA|U\.S\.A\.|US|United States(?: of America)?)$/.exec(first);
  if (statesOnly) {
    return { city: statesOnly[1].trim() || null, state: null, country: 'United States' };
  }
  const elsewhere = /^(.*?),\s*([A-Za-z][A-Za-z .'-]{1,30})$/.exec(first);
  if (elsewhere) {
    return { city: elsewhere[1].trim() || null, state: null, country: elsewhere[2].trim() };
  }
  return { city: first, state: null, country: null };
}

/** The industry of the company, as the profile names it. */
function industryOf(company: YcCompany, criteria: IcpSearchCriteria): string | null {
  if (buildsSoftware(company)) return criteria.industry ?? 'Software';
  if (company.subindustry) {
    const tail = company.subindustry.split('->').pop()?.trim();
    if (tail) return tail;
  }
  return company.industries?.[0] ?? null;
}

/**
 * The industry below the main one.
 *
 * A company that says it sells software as a service is one, whatever else
 * the directory calls it. A company that does not say so keeps the industry
 * the directory gives it.
 */
function subIndustryOf(company: YcCompany): string | null {
  if (sellsSaas(company)) return 'SaaS';
  if (company.subindustry) {
    const tail = company.subindustry.split('->').pop()?.trim();
    // A company the directory only calls "B2B" has no industry below the
    // main one, so the tag of the company is used instead.
    if (tail && tail.toLowerCase() !== 'b2b') return tail;
  }
  const tag = tagsOf(company).find((tag) => SOFTWARE_TAGS.some((word) => tag.includes(word)));
  return tag ? tag.replace(/\b\w/g, (letter) => letter.toUpperCase()) : null;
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

/** The team the directory reports, when it is a number of people. */
function teamSize(company: YcCompany): number | null {
  const size = company.team_size;
  if (typeof size !== 'number' || !Number.isFinite(size)) return null;
  if (size <= 0 || size > LARGEST_TEAM) return null;
  return Math.round(size);
}

/**
 * Whether the company is one the profile is looking for.
 *
 * The profile asks for software companies of a size, so the team decides
 * first and the software evidence decides second. A company that the
 * directory says has been bought or that has stopped operating is left out:
 * it does not hire a revenue team any more.
 */
function matchesProfile(company: YcCompany, criteria: IcpSearchCriteria): boolean {
  const status = (company.status ?? '').toLowerCase();
  if (status === 'acquired' || status === 'inactive') return false;
  // The directory holds consumer companies as well, so the industry decides
  // whether a company is one of the business-to-business ones.
  const industries = company.industries ?? [];
  if (industries.length && !industries.some((industry) => industry.toLowerCase() === 'b2b')) return false;
  const employees = teamSize(company);
  if (employees !== null) {
    if (criteria.employeeMin !== null && criteria.employeeMin !== undefined && employees < criteria.employeeMin) return false;
    if (criteria.employeeMax !== null && criteria.employeeMax !== undefined && employees > criteria.employeeMax) return false;
  }
  return buildsSoftware(company);
}

/** The search index, asked for every partition of the directory in one call. */
async function searchIndex(
  cred: SearchCredential,
  facetFilters: string[],
  partitions: string[],
): Promise<YcCompany[]> {
  const attributes = [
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
    'stage',
    'status',
    'all_locations',
  ].join(',');

  const requests = partitions.map((partition) => ({
    indexName: INDEX_NAME,
    params: new URLSearchParams({
      query: '',
      hitsPerPage: String(RECORDS_PER_QUERY),
      facetFilters: JSON.stringify([...facetFilters, partition]),
      attributesToRetrieve: attributes,
    }).toString(),
  }));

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
    body: JSON.stringify({ requests }),
    timeoutMs: 30_000,
    retries: 1,
    cacheTtlMs: 60 * 60 * 1000,
    // The index is an API, not a page of a site that asks for a robot.
    respectRobots: false,
  });
  if (!res.ok) {
    log.warn('the YC search did not answer', { status: res.status });
    return [];
  }

  let batches: { hits?: YcCompany[] }[] = [];
  try {
    batches = JSON.parse(res.body)?.results ?? [];
  } catch {
    return [];
  }

  const seen = new Set<string>();
  const out: YcCompany[] = [];
  for (const batch of batches) {
    for (const hit of batch.hits ?? []) {
      const key = String(hit.objectID ?? hit.slug ?? hit.name ?? '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(hit);
    }
  }
  return out;
}

/**
 * The industries of the directory, so the search can be split into the
 * partitions the search index allows.
 */
async function partitionsOf(cred: SearchCredential, facetFilters: string[]): Promise<string[]> {
  const res = await httpRequest({
    provider: 'ycombinator',
    operation: 'facets',
    url: (env.YC_ALGOLIA_BASE_URL || 'https://' + cred.app.toLowerCase() + '-dsn.algolia.net') + '/1/indexes/*/queries',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-algolia-api-key': cred.key,
      'x-algolia-application-id': cred.app,
    },
    body: JSON.stringify({
      requests: [
        {
          indexName: INDEX_NAME,
          params: new URLSearchParams({
            query: '',
            hitsPerPage: '0',
            facets: 'subindustry',
            facetFilters: JSON.stringify(facetFilters),
          }).toString(),
        },
      ],
    }),
    timeoutMs: 25_000,
    retries: 1,
    cacheTtlMs: 60 * 60 * 1000,
    respectRobots: false,
  });
  if (!res.ok) return [];
  try {
    const facets = JSON.parse(res.body)?.results?.[0]?.facets?.subindustry ?? {};
    return Object.keys(facets).map((value) => 'subindustry:"' + value + '"');
  } catch {
    return [];
  }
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

  const partitions = await partitionsOf(cred, facetFilters);
  // Without the industries the search cannot be split, and a search that is
  // not split never reaches past a thousand companies.
  if (!partitions.length) return [];

  const hits = await searchIndex(cred, facetFilters, partitions);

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

    const place = parseLocation(hit.all_locations);
    const country2 = countryOf(hit) ?? place.country;

    out.push({
      name,
      website: website || null,
      domain,
      industry: industryOf(hit, criteria),
      subIndustry: subIndustryOf(hit),
      description: description || null,
      headquarters: [place.city, place.state, country2].filter(Boolean).join(', ') || null,
      country: country2,
      city: place.city,
      state: place.state,
      companyStatus: 'startup',
      employeeCount: teamSize(hit),
      linkedinUrl: null,
      source: 'ycombinator',
      sourceUrl: hit.slug ? 'https://www.ycombinator.com/companies/' + hit.slug : null,
      notes: [
        hit.batch ? 'YC ' + hit.batch : null,
        hit.stage ? hit.stage + ' stage' : null,
        hit.isHiring ? 'hiring now' : null,
      ]
        .filter(Boolean)
        .join(' \u00b7 ') || null,
      raw: {
        ycSlug: hit.slug ?? null,
        batch: hit.batch ?? null,
        tags: hit.tags ?? [],
        industries: hit.industries ?? [],
        subindustry: hit.subindustry ?? null,
        isHiring: hit.isHiring ?? null,
        status: hit.status ?? null,
        stage: hit.stage ?? null,
        oneLiner: hit.one_liner ?? null,
        allLocations: hit.all_locations ?? null,
      },
    });
  }

  // A company that says it is hiring comes first, and a small company comes
  // before a big one, because that is the order the profile asks for.
  out.sort((a, b) => {
    const hiringA = (a.raw as { isHiring?: boolean }).isHiring ? 1 : 0;
    const hiringB = (b.raw as { isHiring?: boolean }).isHiring ? 1 : 0;
    if (hiringA !== hiringB) return hiringB - hiringA;
    return (a.employeeCount ?? 9999) - (b.employeeCount ?? 9999);
  });

  log.info('YC companies found', { hits: hits.length, matching: out.length });
  return out;
}
