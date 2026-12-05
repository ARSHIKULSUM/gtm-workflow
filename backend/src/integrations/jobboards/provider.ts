import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { isRevenueRole } from '../roles.js';
import {
  fetchArbeitnowPostings,
  fetchHnHiringPostings,
  fetchJobicyPostings,
  fetchRemoteOkPostings,
  resolveCompanyDomain,
  type ResolverBudget,
} from './boards.js';
import { usCompatibility } from './parse.js';
import type { IcpSearchCriteria, DiscoveredCompany } from '../types.js';
import type {
  JobBoardCompany,
  JobBoardDiscoveryResult,
  JobBoardHiringSignal,
  JobPosting,
} from './types.js';

const log = logger.child('jobboards');

export interface JobBoardOptions {
  /** The boards to read. Empty means every free board. */
  boards?: string[];
  /** How long the provider may run. */
  budgetMs?: number;
  /** How many domains may be confirmed by fetching the page of the company. */
  maxVerifications?: number;
  /** How many companies may be looked up on Wikidata. */
  maxLookups?: number;
  /** How many "who is hiring" threads of Hacker News are read. */
  hnThreads?: number;
}

/** A group of postings of one company, with what the boards say about it. */
interface PreparedCompany {
  name: string;
  postings: JobPosting[];
  revenueRoles: string[];
  usCompatible: boolean | null;
  keywordHits: string[];
  source: string;
  sourceUrl: string | null;
  score: number;
}

function groupByCompany(postings: JobPosting[]): Map<string, JobPosting[]> {
  const groups = new Map<string, JobPosting[]>();
  for (const posting of postings) {
    const key = normalizeCompanyName(posting.companyName);
    if (!key) continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(posting);
    else groups.set(key, [posting]);
  }
  return groups;
}

function keywordHits(criteria: IcpSearchCriteria, postings: JobPosting[]): string[] {
  const terms = [...(criteria.keywords ?? []), criteria.industry ?? '', criteria.subIndustry ?? '']
    .map((term) => (term ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (!terms.length) return [];
  const haystack = postings.map((posting) => (posting.role ?? '') + ' ' + (posting.text ?? '')).join(' ').toLowerCase();
  return terms.filter((term) => haystack.includes(term));
}

/**
 * How well a company fits the ICP.
 *
 * A company that hires revenue roles comes first, then the companies that are
 * open to the country of the ICP, then the ones whose postings use the words
 * of the ICP.
 */
function scoreCompany(company: {
  revenueRoles: string[];
  usCompatible: boolean | null;
  keywordHits: string[];
  postings: JobPosting[];
  domain: string | null;
}): number {
  let value = 0;
  value += company.revenueRoles.length * 5;
  if (company.usCompatible === true) value += 3;
  value += company.keywordHits.length * 2;
  value += Math.min(company.postings.length, 4);
  if (company.domain) value += 2;
  return value;
}

/**
 * Companies from the free job boards.
 *
 * The boards are free and need no key. A posting names the company, so the
 * provider finds real companies that are hiring now. The domain of the company
 * is only stored when it can be shown: a link of the posting that carries the
 * name, a page whose title names the company, or the official website that
 * Wikidata knows.
 */
export async function discoverCompaniesOnJobBoards(
  criteria: IcpSearchCriteria,
  limit: number,
  options: JobBoardOptions = {},
): Promise<JobBoardDiscoveryResult> {
  const wanted = new Set((options.boards ?? []).map((board) => board.trim().toLowerCase()).filter(Boolean));
  const use = (id: string): boolean => !wanted.size || wanted.has(id);

  const deadline = Date.now() + (options.budgetMs ?? env.JOB_BOARD_BUDGET_MS);
  const postings: JobPosting[] = [];
  const errors: string[] = [];

  const readers: { id: string; read: () => Promise<JobPosting[]> }[] = [];
  if (use('remoteok')) readers.push({ id: 'remoteok', read: fetchRemoteOkPostings });
  if (use('jobicy')) readers.push({ id: 'jobicy', read: fetchJobicyPostings });
  if (use('arbeitnow')) readers.push({ id: 'arbeitnow', read: fetchArbeitnowPostings });
  if (use('hn')) readers.push({ id: 'hn', read: () => fetchHnHiringPostings(options.hnThreads ?? 3) });

  const read = await Promise.all(
    readers.map(async (reader) => {
      try {
        return await reader.read();
      } catch (err) {
        log.warn('a job board failed', { board: reader.id, err: String(err) });
        errors.push(reader.id + ': ' + String(err));
        return [] as JobPosting[];
      }
    }),
  );
  for (const rows of read) postings.push(...rows);

  // The boards are read first and the companies are ranked, because the budget
  // for the lookups is small and it has to go to the companies that fit the
  // ICP best.
  const prepared: PreparedCompany[] = [];
  for (const [, group] of groupByCompany(postings)) {
    const name = group[0]?.companyName ?? '';
    if (!name) continue;
    const revenueRoles = [
      ...new Set(
        group
          .map((posting) => (posting.role ?? '').trim())
          .filter((role) => role && isRevenueRole(role))
          .map((role) => role),
      ),
    ];
    const locations = group.map((posting) => posting.location).filter((location): location is string => Boolean(location));
    let compatibility = locations.length
      ? locations.map((location) => usCompatibility(location)).find((value) => value !== null && value !== undefined) ?? null
      : null;
    if (compatibility === null) {
      // A comment without a short place still names the places it hires in.
      const text = group.find((posting) => (posting.text ?? '').length > 40)?.text ?? '';
      compatibility = usCompatibility(text);
    }
    const hits = keywordHits(criteria, group);
    prepared.push({
      name,
      postings: group,
      revenueRoles,
      usCompatible: compatibility,
      keywordHits: hits,
      source: group[0]?.source ?? 'job_board',
      sourceUrl: group[0]?.url ?? null,
      score: scoreCompany({ revenueRoles, usCompatible: compatibility, keywordHits: hits, postings: group, domain: null }),
    });
  }
  prepared.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const budget: ResolverBudget = {
    deadline,
    verificationsLeft: options.maxVerifications ?? env.JOB_BOARD_MAX_VERIFICATIONS,
    lookupsLeft: options.maxLookups ?? env.JOB_BOARD_MAX_LOOKUPS,
  };

  const companies: JobBoardCompany[] = [];
  const hiringSignals: JobBoardHiringSignal[] = [];

  for (const item of prepared) {
    let domain: string | null = null;
    let domainEvidence: string | null = null;
    let employeeCount: number | null = null;
    const resolved = await resolveCompanyDomain(item.name, item.postings, budget);
    if (resolved) {
      domain = resolved.domain;
      domainEvidence = resolved.evidence;
      employeeCount = resolved.employeeCount;
    }
    companies.push({
      name: item.name,
      postings: item.postings,
      revenueRoles: item.revenueRoles,
      domain,
      domainEvidence,
      employeeCount,
      usCompatible: item.usCompatible,
      keywordHits: item.keywordHits,
      source: item.source,
      sourceUrl: item.sourceUrl,
    });

    if (item.revenueRoles.length) {
      const roles = item.postings
        .filter((posting) => isRevenueRole(posting.role ?? ''))
        .map((posting) => ({
          title: (posting.role ?? '').trim(),
          url: posting.url,
          publishedAt: posting.publishedAt,
        }));
      hiringSignals.push({
        companyName: item.name,
        roles,
        source: item.source,
      });
    }
  }

  const out: DiscoveredCompany[] = [];
  for (const company of companies) {
    out.push({
      name: company.name,
      website: company.domain ? 'https://' + company.domain : null,
      domain: company.domain,
      industry: null,
      subIndustry: null,
      description: describeCompany(company),
      headquarters: null,
      country: null,
      employeeCount: company.employeeCount,
      linkedinUrl: null,
      source: company.source,
      sourceUrl: company.sourceUrl,
      raw: {
        board: company.postings[0]?.board ?? null,
        roles: company.postings.map((posting) => posting.role).filter(Boolean),
        revenueRoles: company.revenueRoles,
        locations: company.postings.map((posting) => posting.location).filter(Boolean),
        postedAt: company.postings.map((posting) => posting.publishedAt).filter(Boolean),
        keywordHits: company.keywordHits,
        usCompatible: company.usCompatible,
        domainEvidence: company.domainEvidence,
      },
    });
  }

  const stats = {
    postings: postings.length,
    companies: companies.length,
    withDomain: companies.filter((company) => company.domain).length,
    revenueCompanies: hiringSignals.length,
    boards: readers.map((reader) => reader.id),
  };
  log.info('job board discovery finished', { ...stats, errors });
  return { companies: out.slice(0, Math.max(limit * 3, limit)), hiringSignals, stats };
}

/**
 * What the workspace knows about the company.
 *
 * The text of the posting is the company talking about itself, so it is used
 * as the description. A posting without text only proves that the company
 * hires a role, and that is what the description says.
 */
function describeCompany(company: JobBoardCompany): string | null {
  const withText = company.postings.find((posting) => (posting.text ?? '').length > 80);
  if (withText?.text) return withText.text.slice(0, 500);
  const roles = company.revenueRoles.length ? company.revenueRoles : company.postings.map((posting) => posting.role).filter(Boolean);
  if (!roles.length) return null;
  const locations = [...new Set(company.postings.map((posting) => posting.location).filter(Boolean))];
  const where = locations.length ? ' (' + locations.slice(0, 3).join('; ') + ')' : '';
  return 'Hiring: ' + roles.slice(0, 6).join('; ') + where;
}
