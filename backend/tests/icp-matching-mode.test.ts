import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

/**
 * How a company is matched.
 *
 * Two questions decide it: whether a company that failed no criterion but is
 * missing a fact counts as a match, and whether a profile that asks for a
 * funding stage also accepts a later one.
 */

let createIcp: typeof import('../src/modules/icp/icp.service.js').createIcp;
let evaluateCompany: typeof import('../src/modules/icp/criteria.js').evaluateCompany;

beforeAll(async () => {
  runMigrations();
  ({ createIcp } = await import('../src/modules/icp/icp.service.js'));
  ({ evaluateCompany } = await import('../src/modules/icp/criteria.js'));
});

function byKey(criteria: { key: string; status: string }[], key: string) {
  return criteria.find((criterion) => criterion.key === key);
}

const ICP = {
  name: 'b2b saas in the united states',
  industry: 'Software',
  subIndustry: 'SaaS',
  country: 'United States',
  employeeMin: 5,
  employeeMax: 200,
  companyStage: 'startup',
  fundingStage: 'Series A',
  businessModel: 'B2B SaaS',
  keywords: ['saas'],
} as never;

const COMPANY = {
  id: 'cmp_matching',
  name: 'Acme SaaS',
  industry: 'Software',
  subIndustry: 'SaaS',
  description: 'A saas company for business buyers',
  employeeCount: 60,
  country: 'United States',
  fundingStage: 'Series A',
  companyStatus: 'startup',
} as never;

describe('matching a company against a profile', () => {
  it('matches a company that fails nothing and reaches the line', () => {
    const icp = createIcp(ICP);
    const evaluation = evaluateCompany(COMPANY, icp, null, null);
    expect(evaluation.failed).toBe(0);
    expect(evaluation.verdict).toBe('match');
  });

  it('does not match a company that breaks a rule', () => {
    const icp = createIcp(ICP);
    const big = { ...(COMPANY as unknown as Record<string, unknown>), employeeCount: 5000 } as never;
    const evaluation = evaluateCompany(big, icp, null, null);
    expect(evaluation.verdict).toBe('no_match');
    expect(byKey(evaluation.criteria, 'companySize')?.status).toBe('fail');
  });

  it('earns less when a fact is missing, but still matches on what is known', () => {
    const icp = createIcp(ICP);
    const complete = evaluateCompany(COMPANY, icp, null, null);
    const unknown = { ...(COMPANY as unknown as Record<string, unknown>), fundingStage: null } as never;
    const evaluation = evaluateCompany(unknown, icp, null, null);
    expect(evaluation.failed).toBe(0);
    // The stage is unknown, so the company earns less than it could.
    expect(evaluation.score).toBeLessThan(complete.score);
    expect(byKey(evaluation.criteria, 'fundingStage')?.status).toBe('unknown');
    // It still matches: it broke no rule, and what is known about it is
    // enough.
    expect(evaluation.verdict).toBe('match');
  });

  it('does not match a company that is missing too much', () => {
    const icp = createIcp(ICP);
    const bare = {
      ...(COMPANY as unknown as Record<string, unknown>),
      fundingStage: null,
      employeeCount: null,
      country: null,
      companyStatus: null,
    } as never;
    const evaluation = evaluateCompany(bare, icp, null, null);
    expect(evaluation.failed).toBe(0);
    expect(evaluation.score).toBeLessThan(70);
    expect(evaluation.verdict).toBe('needs_more_data');
  });

  it('asks every criterion to pass in strict mode', () => {
    const icp = createIcp({ ...(ICP as unknown as Record<string, unknown>), matchMode: 'strict' } as never);
    const unknown = { ...(COMPANY as unknown as Record<string, unknown>), fundingStage: null } as never;
    const evaluation = evaluateCompany(unknown, icp, null, null);
    expect(evaluation.verdict).toBe('needs_more_data');
  });

  it('accepts a later funding stage when the profile asks for one or later', () => {
    const icp = createIcp(ICP);
    const later = { ...(COMPANY as unknown as Record<string, unknown>), fundingStage: 'Series C' } as never;
    const evaluation = evaluateCompany(later, icp, null, null);
    expect(byKey(evaluation.criteria, 'fundingStage')?.status).toBe('pass');
  });

  it('does not accept an earlier funding stage', () => {
    const icp = createIcp(ICP);
    const earlier = { ...(COMPANY as unknown as Record<string, unknown>), fundingStage: 'Seed' } as never;
    const evaluation = evaluateCompany(earlier, icp, null, null);
    expect(byKey(evaluation.criteria, 'fundingStage')?.status).toBe('fail');
  });

  it('asks for exactly that stage when the profile says so', () => {
    const icp = createIcp({ ...(ICP as unknown as Record<string, unknown>), fundingStageMode: 'exact' } as never);
    const later = { ...(COMPANY as unknown as Record<string, unknown>), fundingStage: 'Series C' } as never;
    const evaluation = evaluateCompany(later, icp, null, null);
    expect(byKey(evaluation.criteria, 'fundingStage')?.status).toBe('fail');
  });
});
