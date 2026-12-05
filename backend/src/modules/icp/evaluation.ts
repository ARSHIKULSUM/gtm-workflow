import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { getIcp, defaultWeights } from './icp.service.js';
import {
  companyCriteria,
  contactCriteria,
  evaluateCompany,
  type CompanyEvaluation,
  type CompanySignals,
  type CriterionVerdict,
} from './criteria.js';

/**
 * The judgement of a workspace against one profile.
 *
 * Every company is judged against every criterion the profile stores, and the
 * verdict of each criterion is kept. That gives three things the workspace
 * did not have before: a funnel that shows what the profile actually removed,
 * a reason on every company, and a count of the companies that cannot be
 * judged because the data is missing.
 */

export interface CriterionSummary {
  key: string;
  label: string;
  scope: 'company' | 'contact';
  /** The profile asks for this criterion. */
  configured: boolean;
  /** Companies where the criterion could be judged. */
  judged: number;
  passed: number;
  failed: number;
  unknown: number;
  /** Companies the criterion was applied to at all. */
  coverage: number;
  /** The reason the criterion was unknown for the companies it could not judge. */
  unknownReason: string | null;
}

export interface EvaluationReport {
  icpId: string;
  icpName: string;
  evaluatedAt: string;
  companies: number;
  matches: number;
  noMatches: number;
  needsMoreData: number;
  /** The criteria that the profile stores, with what they removed. */
  criteria: CriterionSummary[];
  /** The companies that match, the best first. */
  topMatches: { companyId: string; name: string; score: number; verdict: string }[];
}

function signalsFor(company: typeof schema.companies.$inferSelect): CompanySignals {
  const rows = db
    .select()
    .from(schema.buyingSignals)
    .where(eq(schema.buyingSignals.companyId, company.id))
    .all()
    .filter((signal) => signal.status !== 'dismissed' && signal.status !== 'superseded');
  const types = [...new Set(rows.map((row) => row.signalType))];
  const bestPriority = rows.reduce((best, row) => Math.max(best, row.priorityScore ?? 0), 0);
  // A negative signal is evidence against the company, so it is kept apart
  // from the buying signals.
  const negativeTypes = types.filter((type) => type === 'careers_page_gone') as string[];
  return {
    count: rows.length - negativeTypes.length,
    types: types.filter((type) => !negativeTypes.includes(type)),
    bestPriority,
    negativeTypes,
    // A careers page that was read and answered is a page that is still
    // there, so the negative signal is known even when the negative sweep
    // never ran over the company.
    careersChecked:
      Boolean(company.careersCheckedAt) ||
      company.careersRolesStatus === 'read' ||
      company.careersRolesStatus === 'no_roles',
  };
}

/**
 * The contact that fits the profile best.
 *
 * A company is judged with the person who matches the target roles, because
 * the role criteria belong to a person and not to a company.
 */
function bestContact(
  company: typeof schema.companies.$inferSelect,
  icp: typeof schema.icpProfiles.$inferSelect,
  contacts: (typeof schema.contacts.$inferSelect)[],
  weights: Record<string, number>,
): (typeof schema.contacts.$inferSelect) | null {
  let best: (typeof schema.contacts.$inferSelect) | null = null;
  let bestPasses = -1;
  let bestFails = Number.MAX_SAFE_INTEGER;
  for (const contact of contacts) {
    const criteria = contactCriteria(contact, company, icp, weights);
    const passes = criteria.filter((c) => c.status === 'pass').length;
    const fails = criteria.filter((c) => c.status === 'fail').length;
    if (passes > bestPasses || (passes === bestPasses && fails < bestFails)) {
      best = contact;
      bestPasses = passes;
      bestFails = fails;
    }
  }
  return best;
}

/** Judge one company and keep the verdict. */
export function evaluateAndStore(
  company: typeof schema.companies.$inferSelect,
  icp: typeof schema.icpProfiles.$inferSelect,
  contacts: (typeof schema.contacts.$inferSelect)[],
): CompanyEvaluation {
  const weights = { ...defaultWeights(), ...(icp.weights ?? {}) } as Record<string, number>;
  const contact = bestContact(company, icp, contacts, weights);
  const evaluation = evaluateCompany(company, icp, contact, signalsFor(company), weights);

  db.delete(schema.companyIcpEvaluations)
    .where(and(eq(schema.companyIcpEvaluations.icpProfileId, icp.id), eq(schema.companyIcpEvaluations.companyId, company.id)))
    .run();
  db.insert(schema.companyIcpEvaluations)
    .values({
      id: newId('eval'),
      companyId: company.id,
      icpProfileId: icp.id,
      contactId: evaluation.contactId,
      verdict: evaluation.verdict,
      score: evaluation.score,
      criteria: evaluation.criteria,
      passed: evaluation.passed,
      failed: evaluation.failed,
      unknownCount: evaluation.unknown,
      judged: evaluation.judged,
      excludedReason: evaluation.excludedReason,
      evaluatedAt: evaluation.evaluatedAt,
      isCurrent: true,
    })
    .run();
  return evaluation;
}

/**
 * Judge every company of the workspace against the profile.
 *
 * The result is the funnel of the profile: how many companies there are, how
 * many match, and what every criterion removed.
 */
export function evaluateProfile(icpId: string): EvaluationReport {
  const icp = getIcp(icpId);
  if (!icp) throw new Error('ICP profile not found: ' + icpId);

  const companies = db.select().from(schema.companies).all().filter((company) => !company.mergedIntoId);
  const contacts = db.select().from(schema.contacts).all().filter((contact) => !contact.mergedIntoId);
  const byCompany = new Map<string, (typeof schema.contacts.$inferSelect)[]>();
  for (const contact of contacts) {
    if (!contact.companyId) continue;
    const list = byCompany.get(contact.companyId) ?? [];
    list.push(contact);
    byCompany.set(contact.companyId, list);
  }

  const evaluations: CompanyEvaluation[] = [];
  for (const company of companies) {
    evaluations.push(evaluateAndStore(company, icp, byCompany.get(company.id) ?? []));
  }

  // The funnel: what every criterion removed.
  const summary = new Map<string, CriterionSummary>();
  const labelOf = new Map<string, { label: string; scope: 'company' | 'contact' }>();
  for (const evaluation of evaluations) {
    for (const criterion of evaluation.criteria) {
      labelOf.set(criterion.key, { label: criterion.label, scope: criterion.scope });
      const entry =
        summary.get(criterion.key) ??
        ({
          key: criterion.key,
          label: criterion.label,
          scope: criterion.scope,
          configured: true,
          judged: 0,
          passed: 0,
          failed: 0,
          unknown: 0,
          coverage: 0,
          unknownReason: null,
        } satisfies CriterionSummary);
      entry.coverage += 1;
      if (criterion.status === 'pass') {
        entry.passed += 1;
        entry.judged += 1;
      } else if (criterion.status === 'fail') {
        entry.failed += 1;
        entry.judged += 1;
      } else if (criterion.status === 'unknown') {
        entry.unknown += 1;
        if (!entry.unknownReason) entry.unknownReason = criterion.reason;
      }
      summary.set(criterion.key, entry);
    }
  }

  const criteria = [...summary.values()].sort((a, b) => b.coverage - a.coverage || a.key.localeCompare(b.key));
  const topMatches = evaluations
    .filter((evaluation) => evaluation.verdict !== 'no_match')
    .sort((a, b) => b.score - a.score)
    .slice(0, 25)
    .map((evaluation) => ({
      companyId: evaluation.companyId,
      name: companies.find((company) => company.id === evaluation.companyId)?.name ?? evaluation.companyId,
      score: evaluation.score,
      verdict: evaluation.verdict,
    }));

  return {
    icpId: icp.id,
    icpName: icp.name,
    evaluatedAt: new Date().toISOString(),
    companies: evaluations.length,
    matches: evaluations.filter((evaluation) => evaluation.verdict === 'match').length,
    noMatches: evaluations.filter((evaluation) => evaluation.verdict === 'no_match').length,
    needsMoreData: evaluations.filter((evaluation) => evaluation.verdict === 'needs_more_data').length,
    criteria,
    topMatches,
  };
}

/** The verdict of one company, as it was stored. */
export function evaluationFor(companyId: string, icpId: string): (typeof schema.companyIcpEvaluations.$inferSelect) | null {
  return (
    db
      .select()
      .from(schema.companyIcpEvaluations)
      .where(and(eq(schema.companyIcpEvaluations.companyId, companyId), eq(schema.companyIcpEvaluations.icpProfileId, icpId)))
      .get() ?? null
  );
}

/** The verdict of one company for every profile it was judged against. */
export function evaluationsForCompany(companyId: string): (typeof schema.companyIcpEvaluations.$inferSelect)[] {
  return db
    .select()
    .from(schema.companyIcpEvaluations)
    .where(eq(schema.companyIcpEvaluations.companyId, companyId))
    .all();
}

/**
 * How much of the workspace can be judged at all.
 *
 * This is the data quality of the profile: a criterion that only 19 of 328
 * companies can be judged on is a criterion that does not work.
 */
export function coverageReport(icpId: string): {
  companies: number;
  contacts: number;
  criteria: { key: string; label: string; scope: string; judged: number; unknown: number; unknownReason: string | null }[];
} {
  const icp = getIcp(icpId);
  if (!icp) throw new Error('ICP profile not found: ' + icpId);
  const companies = db.select().from(schema.companies).all().filter((company) => !company.mergedIntoId);
  const contacts = db.select().from(schema.contacts).all().filter((contact) => !contact.mergedIntoId);
  const weights = { ...defaultWeights(), ...(icp.weights ?? {}) } as Record<string, number>;

  const totals = new Map<string, { label: string; scope: string; judged: number; unknown: number; unknownReason: string | null }>();
  for (const company of companies) {
    const companyContacts = contacts.filter((contact) => contact.companyId === company.id);
    const contact = bestContact(company, icp, companyContacts, weights);
    const criteria: CriterionVerdict[] = [
      ...companyCriteria(company, icp, weights, signalsFor(company)),
      ...contactCriteria(contact, company, icp, weights),
    ];
    for (const criterion of criteria) {
      const entry = totals.get(criterion.key) ?? { label: criterion.label, scope: criterion.scope, judged: 0, unknown: 0, unknownReason: null };
      if (criterion.status === 'pass' || criterion.status === 'fail') entry.judged += 1;
      if (criterion.status === 'unknown') {
        entry.unknown += 1;
        if (!entry.unknownReason) entry.unknownReason = criterion.reason;
      }
      totals.set(criterion.key, entry);
    }
  }
  return {
    companies: companies.length,
    contacts: contacts.length,
    criteria: [...totals.entries()]
      .map(([key, entry]) => ({ key, ...entry }))
      .sort((a, b) => a.judged - b.judged),
  };
}

/** The companies of a profile that were judged, newest first. */
export function evaluatedCompanies(icpId: string, limit = 100): (typeof schema.companyIcpEvaluations.$inferSelect)[] {
  return db
    .select()
    .from(schema.companyIcpEvaluations)
    .where(eq(schema.companyIcpEvaluations.icpProfileId, icpId))
    .all()
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** How many evaluations a profile has, by verdict. */
export function verdictCounts(icpId: string): Record<string, number> {
  const rows = db
    .select()
    .from(schema.companyIcpEvaluations)
    .where(eq(schema.companyIcpEvaluations.icpProfileId, icpId))
    .all();
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.verdict] = (counts[row.verdict] ?? 0) + 1;
  return counts;
}
