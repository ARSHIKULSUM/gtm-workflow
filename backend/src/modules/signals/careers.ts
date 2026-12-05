import { logger } from '../../utils/logger.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { httpRequest } from '../../integrations/http/client.js';
import { extractJobPostings } from '../../integrations/research/website.js';
import { isRevenueRole } from '../../integrations/roles.js';
import { getIcp } from '../icp/icp.service.js';
import { recordHiringSignal } from './hiring.js';
import { isCareersPageGone, recordCareersPageGone } from './negative.js';

const log = logger.child('careers');

export interface CareersRolesReport {
  /** How many careers pages were read. */
  checked: number;
  /** How many of them named at least one role. */
  withRoles: number;
  /** How many companies got a hiring signal. */
  signals: number;
  /** How many careers pages are left to read. */
  remaining: number;
  /** How many pages were read in this run and had been read before. */
  alreadyRead: number;
  errors: string[];
}

/**
 * The roles on the careers page of the company.
 *
 * A directory says that a company is hiring, and the careers page says for
 * which role. The role is what tells a seller whether the company is
 * building a revenue team or a team of engineers, so the roles are read from
 * the page the company publishes itself. Only what the page states is kept:
 * the title of the role, the link to the posting and the date the page gives.
 *
 * The page is read with the robots of the site followed, and a page that was
 * read before is answered from the cache.
 */
export async function recordCareersPageRoles(
  options: { limit?: number; icpId?: string | null } = {},
): Promise<CareersRolesReport> {
  const limit = Math.max(1, Math.min(options.limit ?? 40, 200));
  const icp = options.icpId ? getIcp(options.icpId) : null;
  const all = db
    .select()
    .from(schema.companies)
    .all()
    .filter((company) => !company.mergedIntoId && Boolean(company.careersUrl));

  // A page that has been read is not read again.
  //
  // The sweep used to start at the same company every round, because nothing
  // said which pages had been read already. It read the same sixty pages five
  // times and never reached the other five hundred. The date of the read is
  // what says a page has been seen.
  const alreadyRead = all.filter((company) => Boolean(company.careersRolesAt)).length;
  const companies = all.filter((company) => !company.careersRolesAt);

  const report: CareersRolesReport = { checked: 0, withRoles: 0, signals: 0, remaining: 0, alreadyRead, errors: [] };

  for (const company of companies) {
    if (report.checked >= limit) break;
    const careersUrl = company.careersUrl;
    if (!careersUrl) continue;
    report.checked += 1;
    try {
      const res = await httpRequest({
        provider: 'company_website',
        operation: 'careers',
        url: careersUrl,
        timeoutMs: 20_000,
        retries: 1,
        cacheTtlMs: 12 * 60 * 60 * 1000,
        respectRobots: true,
      });
      if (!res.ok) {
        report.errors.push(company.name + ': the page answered ' + res.status);
        // A page that answered with an error was still read. It is marked so
        // the sweep moves on and does not spend every round on the same
        // broken pages.
        markRead(company.id, 0, 'error', res.status);
        // A page that is not there any more is a company that does not hire
        // now, and that is a negative signal the profile reads.
        if (isCareersPageGone(res.status)) {
          recordCareersPageGone({ id: company.id, name: company.name }, res.status, careersUrl);
        }
        continue;
      }
      const postings = extractJobPostings(res.body, careersUrl);
      // The page has been read, whatever it said. A page that names no role
      // is still a page that was read, and reading it again would tell the
      // same thing.
      markRead(company.id, postings.length, postings.length ? 'read' : 'no_roles', res.status);
      if (!postings.length) continue;
      report.withRoles += 1;
      const revenueJobs = postings
        .filter((posting) => isRevenueRole(posting.title))
        .map((posting) => ({ title: posting.title, url: posting.url, publishedAt: posting.postedAt }));
      if (!revenueJobs.length) continue;
      const written = recordHiringSignal(
        company.id,
        company.name,
        revenueJobs,
        {
          departments: icp?.departments ?? [],
          targetJobTitles: icp?.targetJobTitles ?? [],
          technologies: icp?.technologies ?? [],
        },
        'company_website',
      );
      if (written) {
        report.signals += 1;
        log.info('a hiring signal was recorded from a careers page', { company: company.name, roles: revenueJobs.length });
      }
    } catch (error) {
      report.errors.push(company.name + ': ' + String(error));
      // A page that could not be reached was still tried. It is marked, so
      // the sweep moves on and does not spend every round on the same
      // unreachable pages. The status says what happened, so a page that
      // failed can be looked at again.
      markRead(company.id, 0, 'error');
    }
  }

  // What is left is the pages that have never been read.
  report.remaining = companies.length - report.checked;
  return report;
}

/**
 * Note that the careers page of a company was read.
 *
 * The date is what tells the next round that the page has been seen, and the
 * count is what the page named, so the answer is kept.
 */
function markRead(
  companyId: string,
  roles: number,
  status: 'read' | 'no_roles' | 'error' = 'read',
  httpStatus?: number,
): void {
  const patch: Record<string, unknown> = {
    careersRolesAt: new Date().toISOString(),
    careersRolesStatus: status,
    careersRolesCount: roles,
  };
  // The status the page answered is what says whether the page is still
  // there, so it is kept when the request got one. A request that never
  // arrived has no status, and says nothing.
  if (typeof httpStatus === 'number') {
    patch.careersCheckedAt = new Date().toISOString();
    patch.careersCheckStatus = String(httpStatus);
  }
  db.update(schema.companies).set(patch as never).where(eq(schema.companies.id, companyId)).run();
}
