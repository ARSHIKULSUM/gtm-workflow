import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { sqlite } from '../src/database/client.js';
import {
  BudgetExceededError,
  estimateLinkedinCost,
  estimateMapsCost,
  getBudgetState,
  listApifyRuns,
  reserveBudget,
  settleRun,
} from '../src/integrations/apify/budget.js';

beforeEach(() => {
  runMigrations();
  sqlite.exec('DELETE FROM apify_runs');
});

describe('Apify cost model', () => {
  it('prices the Maps Actor per place', () => {
    const estimate = estimateMapsCost(1000);
    expect(estimate.unit).toBe('places');
    expect(estimate.estimatedUsd).toBeCloseTo(0.7, 6);
    expect(estimate.unitPriceUsd).toBeCloseTo(0.0007, 6);
  });

  it('prices the billed add-ons of the Maps Actor separately', () => {
    const estimate = estimateMapsCost(1000, { extractContacts: true, extractDetails: true });
    // 0.0007 * 12 (contacts) * 2 (details)
    expect(estimate.estimatedUsd).toBeCloseTo(16.8, 4);
  });

  it('prices the LinkedIn Actor per profile and per extra section', () => {
    expect(estimateLinkedinCost(1000).estimatedUsd).toBeCloseTo(2.8, 6);
    expect(estimateLinkedinCost(1000, { extraSections: 3 }).estimatedUsd).toBeCloseTo(11.2, 6);
  });
});

describe('Apify budget ledger', () => {
  it('starts with the full configured budget', () => {
    const state = getBudgetState();
    expect(state.limitUsd).toBe(5);
    expect(state.spentUsd).toBe(0);
    expect(state.reservedUsd).toBe(0);
    expect(state.remainingUsd).toBe(5);
  });

  it('reserves the estimate while a run is in flight', () => {
    const estimate = estimateMapsCost(20);
    const reservation = reserveBudget(estimate, { purpose: 'company_discovery', input: {} });
    expect(reservation.maxTotalChargeUsd).toBeCloseTo(0.1, 6);
    const state = getBudgetState();
    expect(state.reservedUsd).toBeCloseTo(estimate.estimatedUsd, 6);
    expect(state.remainingUsd).toBeCloseTo(5 - estimate.estimatedUsd, 6);
    expect(listApifyRuns(5)[0]!.status).toBe('reserved');
  });

  it('settles a finished run against the reported charge', () => {
    const estimate = estimateMapsCost(20);
    const reservation = reserveBudget(estimate, { purpose: 'company_discovery', input: {} });
    settleRun(reservation.rowId, { status: 'succeeded', actualUsd: 0.0123, actualUnits: 20 });
    const state = getBudgetState();
    expect(state.spentUsd).toBeCloseTo(0.0123, 6);
    expect(state.reservedUsd).toBe(0);
    expect(state.remainingUsd).toBeCloseTo(5 - 0.0123, 6);
  });

  it('charges the estimate when a failed run does not report a charge', () => {
    const estimate = estimateMapsCost(20);
    const reservation = reserveBudget(estimate, { purpose: 'company_discovery', input: {} });
    settleRun(reservation.rowId, { status: 'failed', error: 'boom' });
    const state = getBudgetState();
    expect(state.spentUsd).toBeCloseTo(estimate.estimatedUsd, 6);
    expect(state.remainingUsd).toBeCloseTo(5 - estimate.estimatedUsd, 6);
  });

  it('blocks a run that does not fit into the remaining budget', () => {
    sqlite
      .prepare(
        "INSERT INTO apify_runs (id, provider, actor_id, purpose, status, unit, estimated_units, estimated_cost_usd, actual_cost_usd, created_at) VALUES ('old', 'google_maps_apify', 'vortex_data/google-maps', 'company_discovery', 'succeeded', 'places', 1000, 0.7, 4.999, '2026-01-01T00:00:00Z')",
      )
      .run();
    expect(getBudgetState().remainingUsd).toBeCloseTo(0.001, 6);

    const estimate = estimateMapsCost(2);
    expect(estimate.estimatedUsd).toBeGreaterThan(0.001);
    expect(() => reserveBudget(estimate, { purpose: 'company_discovery', input: {} })).toThrow(BudgetExceededError);
    expect(listApifyRuns(5)).toHaveLength(1);
  });

  it('never reports a negative remaining budget', () => {
    sqlite
      .prepare(
        "INSERT INTO apify_runs (id, provider, actor_id, purpose, status, unit, estimated_units, estimated_cost_usd, actual_cost_usd, created_at) VALUES ('old', 'google_maps_apify', 'vortex_data/google-maps', 'company_discovery', 'succeeded', 'places', 1000, 0.7, 9.5, '2026-01-01T00:00:00Z')",
      )
      .run();
    const state = getBudgetState();
    expect(state.remainingUsd).toBe(0);
  });
});
