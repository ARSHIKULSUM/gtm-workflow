import { desc, eq } from 'drizzle-orm';
import { db, schema, sqlite } from '../../database/client.js';
import { env } from '../../config/env.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';

const log = logger.child('apify-budget');

export type CostUnit = 'places' | 'profiles';

export interface CostEstimate {
  provider: string;
  actorId: string;
  unit: CostUnit;
  units: number;
  /** Effective price per unit, including any add-on multipliers. */
  unitPriceUsd: number;
  estimatedUsd: number;
  /** Human readable explanation of how the estimate was calculated. */
  basis: string;
}

export interface BudgetState {
  /** Hard ceiling configured for this deployment. */
  limitUsd: number;
  /** Cost of finished runs (actual when reported, otherwise the estimate). */
  spentUsd: number;
  /** Cost reserved for runs that are still in flight. */
  reservedUsd: number;
  /** limit - spent - reserved. Never negative. */
  remainingUsd: number;
  totalRuns: number;
}

export class BudgetExceededError extends Error {
  readonly estimate: CostEstimate;
  readonly remainingUsd: number;
  readonly limitUsd: number;

  constructor(message: string, estimate: CostEstimate, remainingUsd: number, limitUsd: number) {
    super(message);
    this.name = 'BudgetExceededError';
    this.estimate = estimate;
    this.remainingUsd = remainingUsd;
    this.limitUsd = limitUsd;
  }
}

function money(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Cost of one Google Maps run.
 *
 * The Actor is priced per scraped place. Contact extraction and place details
 * are billed as separate events by the Actor, so they are priced with a
 * conservative multiplier instead of pretending they are free.
 */
export function estimateMapsCost(
  units: number,
  options: { extractContacts?: boolean; extractDetails?: boolean } = {},
): CostEstimate {
  const base = env.APIFY_MAPS_PRICE_PER_1000_PLACES / 1000;
  let multiplier = 1;
  const parts: string[] = [base + ' USD/place'];
  if (options.extractContacts) {
    multiplier *= env.APIFY_MAPS_CONTACT_MULTIPLIER;
    parts.push('contact extraction x' + env.APIFY_MAPS_CONTACT_MULTIPLIER);
  }
  if (options.extractDetails) {
    multiplier *= env.APIFY_MAPS_DETAILS_MULTIPLIER;
    parts.push('place details x' + env.APIFY_MAPS_DETAILS_MULTIPLIER);
  }
  const unitPriceUsd = base * multiplier;
  const places = Math.max(0, Math.round(units));
  return {
    provider: 'google_maps_apify',
    actorId: env.APIFY_MAPS_ACTOR,
    unit: 'places',
    units: places,
    unitPriceUsd: money(unitPriceUsd),
    estimatedUsd: money(unitPriceUsd * places),
    basis: parts.join(' + '),
  };
}

/**
 * Cost of one LinkedIn run. The published price covers identity and the
 * current position; every additional profile section is one extra request.
 */
export function estimateLinkedinCost(units: number, options: { extraSections?: number } = {}): CostEstimate {
  const base = env.APIFY_LINKEDIN_PRICE_PER_1000_PROFILES / 1000;
  const extraSections = Math.max(0, options.extraSections ?? 0);
  const multiplier = 1 + extraSections * env.APIFY_LINKEDIN_SECTION_MULTIPLIER;
  const unitPriceUsd = base * multiplier;
  const profiles = Math.max(0, Math.round(units));
  return {
    provider: 'linkedin_apify',
    actorId: env.APIFY_LINKEDIN_ACTOR,
    unit: 'profiles',
    units: profiles,
    unitPriceUsd: money(unitPriceUsd),
    estimatedUsd: money(unitPriceUsd * profiles),
    basis:
      base +
      ' USD/profile' +
      (extraSections
        ? ' + ' + extraSections + ' extra section(s) x' + env.APIFY_LINKEDIN_SECTION_MULTIPLIER
        : ''),
  };
}

interface BudgetTotals {
  spent: number;
  failed_spend: number;
  reserved: number;
  total: number;
}

/**
 * Local cost ledger.
 *
 * Finished runs count as spent. A run that failed without reporting a charge is
 * charged with its estimate, because the ledger has to fail closed. Runs that
 * are still in flight keep their estimate reserved so a crashed process can
 * never spend the same budget twice.
 */
export function getBudgetState(): BudgetState {
  const totals = sqlite
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS spent,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS failed_spend,
         COALESCE(SUM(CASE WHEN status IN ('reserved','running') THEN estimated_cost_usd ELSE 0 END), 0) AS reserved,
         COUNT(*) AS total
       FROM apify_runs`,
    )
    .get() as BudgetTotals | undefined;

  const spent = Number(totals?.spent ?? 0) + Number(totals?.failed_spend ?? 0);
  const reserved = Number(totals?.reserved ?? 0);
  const limitUsd = env.APIFY_BUDGET_USD;
  return {
    limitUsd,
    spentUsd: money(spent),
    reservedUsd: money(reserved),
    remainingUsd: Math.max(0, money(limitUsd - spent - reserved)),
    totalRuns: Number(totals?.total ?? 0),
  };
}

export interface ReserveMeta {
  purpose: string;
  input: Record<string, unknown>;
  icpId?: string | null;
  companyId?: string | null;
}

export interface Reservation {
  rowId: string;
  /** Ceiling handed to Apify so the platform stops the run at this price. */
  maxTotalChargeUsd: number;
  state: BudgetState;
}

/**
 * Reserve budget for a run and return the platform charge ceiling.
 * Throws BudgetExceededError when the estimate does not fit into the budget.
 */
export function reserveBudget(estimate: CostEstimate, meta: ReserveMeta): Reservation {
  const state = getBudgetState();
  if (estimate.estimatedUsd > state.remainingUsd + 1e-9) {
    const message =
      'Apify budget exhausted: this run is estimated at $' +
      estimate.estimatedUsd.toFixed(4) +
      ' but only $' +
      state.remainingUsd.toFixed(4) +
      ' of the $' +
      state.limitUsd.toFixed(2) +
      ' budget is left. The run was not started.';
    log.warn('apify run blocked by budget', {
      provider: estimate.provider,
      estimatedUsd: estimate.estimatedUsd,
      remainingUsd: state.remainingUsd,
    });
    throw new BudgetExceededError(message, estimate, state.remainingUsd, state.limitUsd);
  }

  const maxTotalChargeUsd = money(
    Math.min(state.remainingUsd, Math.max(estimate.estimatedUsd, env.APIFY_MAX_RUN_CHARGE_USD)),
  );

  const rowId = newId('apifyrun');
  db.insert(schema.apifyRuns)
    .values({
      id: rowId,
      provider: estimate.provider,
      actorId: estimate.actorId,
      purpose: meta.purpose,
      status: 'reserved',
      unit: estimate.unit,
      estimatedUnits: estimate.units,
      estimatedCostUsd: estimate.estimatedUsd,
      maxTotalChargeUsd,
      priceBasis: estimate.basis,
      input: meta.input,
      icpId: meta.icpId ?? null,
      companyId: meta.companyId ?? null,
      createdAt: new Date().toISOString(),
    })
    .run();

  log.info('apify budget reserved', {
    rowId,
    provider: estimate.provider,
    units: estimate.units,
    estimatedUsd: estimate.estimatedUsd,
    maxTotalChargeUsd,
    remainingUsd: state.remainingUsd,
  });

  return { rowId, maxTotalChargeUsd, state };
}

export function markRunStarted(rowId: string, apifyRunId: string, datasetId?: string | null): void {
  db.update(schema.apifyRuns)
    .set({
      status: 'running',
      apifyRunId,
      datasetId: datasetId ?? null,
      startedAt: new Date().toISOString(),
    })
    .where(eq(schema.apifyRuns.id, rowId))
    .run();
}

export interface SettleResult {
  status: 'succeeded' | 'failed' | 'cancelled';
  actualUsd?: number | null;
  actualUnits?: number | null;
  datasetId?: string | null;
  error?: string | null;
  summary?: Record<string, unknown> | null;
}

/** Reconcile a run with the charge Apify reported and release the reservation. */
export function settleRun(rowId: string, result: SettleResult): void {
  const patch: Record<string, unknown> = {
    status: result.status,
    actualUnits: result.actualUnits ?? null,
    actualCostUsd: typeof result.actualUsd === 'number' ? money(result.actualUsd) : null,
    completedAt: new Date().toISOString(),
  };
  if (result.datasetId) patch.datasetId = result.datasetId;
  if (result.error) patch.error = result.error.slice(0, 2000);
  if (result.summary) patch.resultSummary = result.summary;
  db.update(schema.apifyRuns).set(patch as never).where(eq(schema.apifyRuns.id, rowId)).run();
}

export function listApifyRuns(limit = 20): (typeof schema.apifyRuns.$inferSelect)[] {
  return db.select().from(schema.apifyRuns).orderBy(desc(schema.apifyRuns.createdAt)).limit(limit).all();
}

export function getApifyRun(id: string): (typeof schema.apifyRuns.$inferSelect) | undefined {
  return db.select().from(schema.apifyRuns).where(eq(schema.apifyRuns.id, id)).get();
}
