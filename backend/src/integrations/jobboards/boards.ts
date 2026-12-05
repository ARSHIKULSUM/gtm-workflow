import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeDomain } from '../../utils/domain.js';
import {
  atsSlugFromLinks,
  cleanCompanyName,
  decodeEntities,
  domainFromLinks,
  extractLinks,
  extractTitle,
  isAtsHost,
  isPlausibleCompanyName,
  matchesCompanyLabel,
  normalizeDate,
  parseHnJobRows,
  stripHtml,
  titleMentionsCompany,
} from './parse.js';
import type { JobPosting } from './types.js';

const log = logger.child('jobboards');

/**
 * The free job boards this provider reads.
 *
 * Every board answers without a key. A board whose robots.txt disallows the
 * API is not used: Remote OK asks for a link back, which the posting URL of
 * the company gives, and Remotive disallows "/api/*", so it is left alone.
 */
export const JOB_BOARDS = {
  remoteok: {
    id: 'remoteok' as const,
    source: 'job_board_remoteok',
    url: 'https://remoteok.com/api',
    cacheTtlMs: 30 * 60 * 1000,
  },
  jobicy: {
    id: 'jobicy' as const,
    source: 'job_board_jobicy',
    url: 'https://jobicy.com/api/v2/remote-jobs?count=100',
    cacheTtlMs: 30 * 60 * 1000,
  },
  arbeitnow: {
    id: 'arbeitnow' as const,
    source: 'job_board_arbeitnow',
    url: 'https://www.arbeitnow.com/api/job-board-api',
    cacheTtlMs: 30 * 60 * 1000,
  },
};

const HN_SEARCH = 'https://hn.algolia.com/api/v1/search_by_date?query=%22Ask%20HN%3A%20Who%20is%20hiring%22&tags=story&hitsPerPage=8';
const HN_COMMENTS = 'https://hn.algolia.com/api/v1/search?tags=comment,story_';

async function getJson(
  url: string,
  provider: string,
  operation: string,
  cacheTtlMs: number,
  respectRobots = true,
): Promise<any | null> {
  try {
    const res = await httpRequest({
      provider,
      operation,
      url,
      timeoutMs: 20_000,
      retries: 1,
      cacheTtlMs,
      respectRobots,
      minDelayMs: 150,
    });
    if (!res.ok) {
      log.warn('a job board did not answer', { provider, status: res.status });
      return null;
    }
    return JSON.parse(res.body);
  } catch (err) {
    log.warn('a job board could not be read', { provider, err: String(err) });
    return null;
  }
}

/** The postings of Remote OK. */
export async function fetchRemoteOkPostings(): Promise<JobPosting[]> {
  const board = JOB_BOARDS.remoteok;
  const data = await getJson(board.url, board.source, 'jobs', board.cacheTtlMs);
  if (!Array.isArray(data)) return [];
  const postings: JobPosting[] = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    const company = cleanCompanyName(String((row as any).company ?? ''));
    if (!isPlausibleCompanyName(company)) continue;
    const html = String((row as any).description ?? '');
    const url = typeof (row as any).url === 'string' ? (row as any).url : null;
    postings.push({
      board: board.id,
      source: board.source,
      companyName: company,
      role: String((row as any).position ?? '').trim(),
      url: url ?? 'https://remoteok.com/remote-jobs',
      publishedAt: normalizeDate((row as any).date),
      location: typeof (row as any).location === 'string' ? (row as any).location : null,
      text: stripHtml(html),
      links: extractLinks(html),
    });
  }
  return postings;
}

/**
 * The postings of Arbeitnow.
 *
 * The board is free, needs no key and its robots.txt allows the api path.
 * Every posting names the company that hires.
 */
export async function fetchArbeitnowPostings(): Promise<JobPosting[]> {
  const board = JOB_BOARDS.arbeitnow;
  const data = await getJson(board.url, board.source, 'jobs', board.cacheTtlMs);
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  const postings: JobPosting[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const company = cleanCompanyName(String(row.company_name ?? ''));
    if (!isPlausibleCompanyName(company)) continue;
    const html = String(row.description ?? '');
    postings.push({
      board: board.id,
      source: board.source,
      companyName: company,
      role: String(row.title ?? '').trim(),
      url: typeof row.url === 'string' ? row.url : null,
      publishedAt: normalizeDate(row.created_at),
      location: typeof row.location === 'string' ? row.location : null,
      text: stripHtml(html),
      links: extractLinks(html),
    });
  }
  return postings;
}

/** The postings of Jobicy. */
export async function fetchJobicyPostings(): Promise<JobPosting[]> {
  const board = JOB_BOARDS.jobicy;
  const data = await getJson(board.url, board.source, 'jobs', board.cacheTtlMs);
  const rows: any[] = Array.isArray(data) ? data : (data?.jobList ?? data?.jobs ?? []);
  const postings: JobPosting[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const company = cleanCompanyName(String(row.companyName ?? row.company_name ?? ''));
    if (!isPlausibleCompanyName(company)) continue;
    const html = String(row.jobDescription ?? row.description ?? '');
    postings.push({
      board: board.id,
      source: board.source,
      companyName: company,
      role: String(row.jobTitle ?? row.title ?? '').trim(),
      url: typeof row.url === 'string' ? row.url : 'https://jobicy.com/jobs',
      publishedAt: normalizeDate(row.pubDate ?? row.publishedDate),
      location: typeof row.jobGeo === 'string' ? row.jobGeo : null,
      text: stripHtml(html),
      links: extractLinks(html),
    });
  }
  return postings;
}

/** The postings of the "who is hiring" threads of Hacker News. */
export async function fetchHnHiringPostings(threads = 3): Promise<JobPosting[]> {
  const stories = await getJson(HN_SEARCH, 'job_board_hn', 'threads', 6 * 60 * 60 * 1000);
  const ids = (stories?.hits ?? [])
    .map((hit: any) => String(hit?.objectID ?? ''))
    .filter(Boolean)
    .slice(0, Math.max(1, threads));
  const postings: JobPosting[] = [];
  for (const id of ids) {
    const comments = await getJson(HN_COMMENTS + id + '&hitsPerPage=1000', 'job_board_hn', 'comments', 6 * 60 * 60 * 1000);
    for (const hit of comments?.hits ?? []) {
      const createdAt = normalizeDate(hit?.created_at);
      const storyUrl = 'https://news.ycombinator.com/item?id=' + id;
      const comment = String(hit?.comment_text ?? '');
      for (const row of parseHnJobRows(comment)) {
        postings.push({
          board: 'hn',
          source: 'job_board_hn',
          companyName: row.company,
          role: row.role ?? '',
          url: row.url ?? storyUrl,
          publishedAt: createdAt,
          location: row.location,
          // The comment of the company describes what it does, so it is the
          // text of the posting.
          text: stripHtml(decodeEntities(comment)).slice(0, 800),
          links: row.url ? [row.url] : [],
        });
      }
    }
  }
  return postings;
}

/**
 * The domain of the company, found with the evidence of its own postings.
 *
 * Three steps, in the order that costs the least:
 *
 * 1. a link of the posting that carries the name of the company,
 * 2. the slug of the applicant tracking system, confirmed by the title of
 *    the page it points at,
 * 3. the official website that Wikidata knows for the company.
 */
export interface ResolverBudget {
  deadline: number;
  verificationsLeft: number;
  lookupsLeft: number;
}

export interface ResolvedDomain {
  domain: string;
  evidence: string;
  /** The number of employees, when a source states it. */
  employeeCount: number | null;
}

export async function resolveCompanyDomain(
  companyName: string,
  postings: JobPosting[],
  budget: ResolverBudget,
): Promise<ResolvedDomain | null> {
  const links = postings.flatMap((posting) => posting.links);
  const fromLink = domainFromLinks(companyName, links);
  if (fromLink) return { ...fromLink, employeeCount: null };

  // The applicant tracking system knows the company by a slug.
  const slug = atsSlugFromLinks(links);
  if (slug && matchesCompanyLabel(slug, companyName) && budget.verificationsLeft > 0 && Date.now() < budget.deadline) {
    budget.verificationsLeft -= 1;
    const candidate = slug + '.com';
    const verified = await verifyDomainByTitle(candidate, companyName);
    if (verified) {
      return { domain: candidate, evidence: 'title of ' + candidate + ': ' + verified, employeeCount: null };
    }
  }

  // Wikidata knows the official website of the companies that are described.
  if (budget.lookupsLeft > 0 && Date.now() < budget.deadline) {
    budget.lookupsLeft -= 1;
    const facts = await wikidataFacts(companyName);
    if (facts?.domain) {
      return {
        domain: facts.domain,
        evidence: 'official website of the company on Wikidata',
        employeeCount: facts.employeeCount,
      };
    }
  }
  return null;
}

/**
 * True when the page of the domain names the company.
 *
 * The title is the evidence: a domain that answers with the page of another
 * company is not the domain of this one.
 */
async function verifyDomainByTitle(domain: string, companyName: string): Promise<string | null> {
  try {
    const res = await httpRequest({
      provider: 'company_website',
      operation: 'title-check',
      url: 'https://' + domain + '/',
      timeoutMs: 10_000,
      retries: 0,
      cacheTtlMs: 7 * 24 * 60 * 60 * 1000,
      respectRobots: true,
      minDelayMs: 100,
    });
    if (!res.ok) return null;
    const title = extractTitle(res.body);
    if (!titleMentionsCompany(title, companyName)) return null;
    return title;
  } catch (err) {
    log.debug('a domain could not be confirmed', { domain, err: String(err) });
    return null;
  }
}

/**
 * What Wikidata knows about a company: the official website and the number of
 * employees. The employee count is what the ICP size rule needs, and without
 * it a company of 5000 employees looks the same as one of 20.
 */
async function wikidataFacts(companyName: string): Promise<{ domain: string | null; employeeCount: number | null } | null> {
  // The Wikimedia API is read the way the wikipedia and wikidata providers of
  // this repo read it: the API is the interface that Wikimedia offers for
  // programs, the robots rule covers the pages of the wiki.
  const search = await getJson(
    'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=' +
      encodeURIComponent(companyName) +
      '&language=en&uselang=en&type=item&limit=3&format=json&formatversion=2',
    'wikidata',
    'search',
    12 * 60 * 60 * 1000,
    false,
  );
  const hits: any[] = search?.search ?? [];
  if (!hits.length) return null;
  const lower = companyName.toLowerCase();
  const hit = hits.find((candidate) => String(candidate?.label ?? '').toLowerCase() === lower) ?? hits[0];
  const id = String(hit?.id ?? '');
  if (!id) return null;
  const entity = await getJson(
    'https://www.wikidata.org/w/api.php?action=wbgetentities&ids=' +
      encodeURIComponent(id) +
      '&props=claims|labels&languages=en&format=json&formatversion=2',
    'wikidata',
    'entity',
    12 * 60 * 60 * 1000,
    false,
  );
  const claims = entity?.entities?.[id]?.claims ?? {};
  const website = claims.P856?.[0]?.mainsnak?.datavalue?.value;
  const employees = employeeCountFromQuantity(claims.P1128?.[0]?.mainsnak?.datavalue?.value);
  let domain: string | null = null;
  if (typeof website === 'string') {
    const candidate = normalizeDomain(website);
    const label = candidate.split('.')[0] ?? '';
    // A website that does not carry the name of the company belongs to another
    // company, for instance a group that the company was bought by.
    if (candidate && matchesCompanyLabel(label, companyName)) domain = candidate;
  }
  if (!domain && employees === null) return null;
  return { domain, employeeCount: employees };
}

/** The number of employees of a quantity of Wikidata. */
function employeeCountFromQuantity(value: unknown): number | null {
  if (value && typeof value === 'object' && 'amount' in (value as Record<string, unknown>)) {
    const amount = String((value as { amount: unknown }).amount).replace(/[^\d.]/g, '');
    const parsed = Number(amount);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof value === 'number') return value > 0 ? value : null;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}
