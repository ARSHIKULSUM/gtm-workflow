import { logger } from '../../utils/logger.js';
import { db, schema } from '../../database/client.js';
import { httpRequest } from '../../integrations/http/client.js';
import { extractJobPostings } from '../../integrations/research/website.js';
import { isRevenueRole } from '../../integrations/roles.js';
import { getIcp } from '../icp/icp.service.js';
import { recordHiringSignal } from './hiring.js';

const log = logger.child('careers');

export interface CareersRolesReport {
  /** How many careers pages were read. */
  checked: number;
  /** How many of them named at least one role. */
  withRoles: number;
  /** How many companies got a hiring signal. */
  signals: number;
  /** How many careers pages are left. */
  remaining: number;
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
  const companies = db
    .select()
    .from(schema.companies)
    .all()
    .filter((company) => !company.mergedIntoId && Boolean(company.careersUrl));

  const report: CareersRolesReport = { checked: 0, withRoles: 0, signals: 0, remaining: 0, errors: [] };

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
        continue;
      }
      const postings = extractJobPostings(res.body, careersUrl);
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
    }
  }

  report.remaining = Math.max(0, companies.length - report.checked);
  return report;
}
