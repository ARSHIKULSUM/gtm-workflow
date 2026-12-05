import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { httpRequest } from '../../integrations/http/client.js';
import { logger } from '../../utils/logger.js';

const log = logger.child('negative-signals');

/**
 * The negative signal engine.
 *
 * A positive buying signal is a hypothesis that a company needs something. A
 * negative signal is evidence that it does not: the careers page that was
 * recorded for the company is gone, so the company is probably not hiring now
 * and a pitch would land on nobody.
 *
 * The only evidence that counts is a page that answers "not found". A timeout,
 * a server error or a blocked request is not evidence, and the company is
 * left alone.
 */

export type NegativeSignalType = 'careers_page_gone';

export interface NegativeSignal {
  companyId: string;
  companyName: string;
  type: NegativeSignalType;
  title: string;
  evidence: string;
  status: number;
}

export interface NegativeSignalReport {
  checked: number;
  gone: number;
  alive: number;
  /** Companies the check could not answer for. They are not counted. */
  unknown: number;
  signals: NegativeSignal[];
}

/** The status that says the page is not there any more. */
const GONE_STATUSES = [404, 410];
/** Whether a status says the careers page is not there any more. */
export function isCareersPageGone(status: number): boolean {
  return GONE_STATUSES.includes(status);
}

/**
 * Note that the careers page of a company is gone.
 *
 * The page answered 404 or 410, which is the only evidence that counts. The
 * company is marked as checked and the negative signal is kept, so a company
 * that does not hire any more is not offered as a target.
 */
export function recordCareersPageGone(company: { id: string; name: string }, status: number, url: string): void {
  const now = new Date().toISOString();
  db.update(schema.companies)
    .set({ careersCheckedAt: now, careersCheckStatus: String(status) })
    .where(eq(schema.companies.id, company.id))
    .run();
  recordSignal(
    company.id,
    {
      companyId: company.id,
      companyName: company.name,
      type: 'careers_page_gone',
      title: 'The careers page is gone',
      evidence: url + ' answered ' + status,
      status,
    },
    now,
  );
}

export async function detectNegativeSignals(options: { limit?: number } = {}): Promise<NegativeSignalReport> {
  const limit = Math.max(1, Math.min(options.limit ?? 40, 200));
  const companies = db
    .select()
    .from(schema.companies)
    .all()
    .filter((company) => company.careersUrl && !company.mergedIntoId)
    .slice(0, limit);

  const report: NegativeSignalReport = { checked: 0, gone: 0, alive: 0, unknown: 0, signals: [] };
  const now = new Date().toISOString();

  for (const company of companies) {
    const url = company.careersUrl as string;
    report.checked += 1;
    let status = 0;
    try {
      const response = await httpRequest({
        provider: 'website',
        operation: 'careers_check',
        url,
        timeoutMs: 12_000,
        retries: 0,
        // The answer has to be about now, so it is never read from the cache.
        cacheTtlMs: 0,
        respectRobots: true,
      });
      status = response.status;
    } catch (error) {
      // A request that never arrived is not evidence of anything.
      report.unknown += 1;
      log.debug('the careers page could not be checked', { url, err: String(error) });
      continue;
    }

    if (GONE_STATUSES.includes(status)) {
      report.gone += 1;
      db.update(schema.companies)
        .set({ careersCheckedAt: now, careersCheckStatus: String(status) })
        .where(eq(schema.companies.id, company.id))
        .run();
      const signal: NegativeSignal = {
        companyId: company.id,
        companyName: company.name,
        type: 'careers_page_gone',
        title: 'The careers page is gone',
        evidence: url + ' answered ' + status,
        status,
      };
      report.signals.push(signal);
      recordSignal(company.id, signal, now);
      continue;
    }

    report.alive += 1;
    db.update(schema.companies)
      .set({ careersCheckedAt: now, careersCheckStatus: String(status) })
      .where(eq(schema.companies.id, company.id))
      .run();
  }

  return report;
}

/** Keep one negative signal per company, so a check does not fill the list. */
function recordSignal(companyId: string, signal: NegativeSignal, now: string): void {
  const existing = db
    .select()
    .from(schema.buyingSignals)
    .where(eq(schema.buyingSignals.companyId, companyId))
    .all()
    .filter((row) => row.signalType === signal.type && row.status !== 'dismissed');
  if (existing.length) {
    db.update(schema.buyingSignals)
      .set({
        evidence: signal.evidence,
        discoveredAt: now,
        description:
          'The careers page that was recorded for this company now answers ' +
          signal.status +
          ', so the company may have stopped hiring.',
      })
      .where(eq(schema.buyingSignals.id, existing[0]!.id))
      .run();
    return;
  }
  db.insert(schema.buyingSignals)
    .values({
      id: newId('sig'),
      companyId,
      contactId: null,
      reportId: null,
      signalType: signal.type,
      title: signal.title,
      description:
        'The careers page that was recorded for this company now answers ' +
        signal.status +
        ', so the company may have stopped hiring.',
      evidence: signal.evidence,
      sourceUrl: null,
      sourceTitle: null,
      publishedAt: null,
      discoveredAt: now,
      interpretation: 'A company that no longer shows open roles is a company that is not hiring now.',
      relevanceScore: 40,
      recencyScore: 100,
      evidenceQuality: 90,
      confidence: 85,
      priorityScore: 70,
      status: 'new',
      aiStatus: 'not_needed',
    })
    .run();
}

/** The companies whose careers page is known to be gone. */
export function companiesWithoutCareersPage(): { companyId: string; name: string; status: string | null; checkedAt: string | null }[] {
  return db
    .select()
    .from(schema.companies)
    .all()
    .filter((company) => company.careersCheckStatus && GONE_STATUSES.includes(Number(company.careersCheckStatus)))
    .map((company) => ({
      companyId: company.id,
      name: company.name,
      status: company.careersCheckStatus,
      checkedAt: company.careersCheckedAt,
    }));
}
