import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let createIcp: typeof import('../src/modules/icp/icp.service.js').createIcp;
let evaluateCompany: typeof import('../src/modules/icp/criteria.js').evaluateCompany;
let companyCriteria: typeof import('../src/modules/icp/criteria.js').companyCriteria;
let contactCriteria: typeof import('../src/modules/icp/criteria.js').contactCriteria;
let decisionMakerTypeFor: typeof import('../src/modules/icp/criteria.js').decisionMakerTypeFor;

beforeAll(async () => {
  runMigrations();
  ({ createIcp } = await import('../src/modules/icp/icp.service.js'));
  ({ evaluateCompany, companyCriteria, contactCriteria, decisionMakerTypeFor } = await import('../src/modules/icp/criteria.js'));
});

/** A profile that asks for every criterion the workspace can judge. */
const FULL_ICP = {
  name: 'every criterion',
  industry: 'Software',
  subIndustry: 'SaaS',
  country: 'United States',
  state: 'California',
  employeeMin: 5,
  employeeMax: 200,
  revenueMin: 1,
  revenueMax: 100,
  companyStage: 'scaleup',
  fundingStage: 'Series A',
  businessModel: 'subscription',
  technologies: ['HubSpot', 'Salesforce'],
  keywords: ['saas', 'b2b software'],
  excludedIndustries: ['marketing agency'],
  excludedCompanyTypes: ['staffing agency'],
  targetJobTitles: ['VP of Sales'],
  seniorityLevels: ['vp'],
  departments: ['sales'],
  decisionMakerTypes: ['champion'],
  contactLocation: 'California',
  excludedJobTitles: ['intern'],
  buyingSignals: ['hiring_expansion'],
} as never;

const FULL_COMPANY = {
  id: 'cmp_full',
  name: 'Acme SaaS',
  industry: 'Software',
  subIndustry: 'SaaS',
  description: 'A b2b software company with a subscription business',
  employeeCount: 120,
  revenueEstimate: 40,
  country: 'United States',
  state: 'California',
  city: 'San Francisco',
  fundingStage: 'Series A',
  companyStatus: 'scaleup',
  technologies: ['HubSpot', 'Salesforce'],
} as never;

const FULL_CONTACT = {
  id: 'con_full',
  companyId: 'cmp_full',
  fullName: 'Jane Doe',
  jobTitle: 'VP of Sales',
  department: 'sales',
  seniority: 'vp',
  location: 'California',
} as never;

function byKey(criteria: { key: string; status: string }[], key: string) {
  return criteria.find((criterion) => criterion.key === key);
}

describe('the ICP criterion engine', () => {
  it('judges every criterion the profile stores', () => {
    const icp = createIcp(FULL_ICP);
    const evaluation = evaluateCompany(FULL_COMPANY, icp, FULL_CONTACT, { count: 1, types: ['hiring_expansion'], bestPriority: 80 });
    const keys = evaluation.criteria.map((criterion) => criterion.key);
    // Every criterion of the profile has to be there, not only the ones the
    // score used to look at.
    for (const key of [
      'industry',
      'companySize',
      'geography',
      'revenue',
      'technology',
      'keywords',
      'fundingStage',
      'companyStage',
      'businessModel',
      'buyingSignal',
      'excludedIndustries',
      'excludedCompanyTypes',
      'decisionMakerRole',
      'seniority',
      'department',
      'decisionMakerType',
      'contactLocation',
      'excludedJobTitles',
    ]) {
      expect(keys).toContain(key);
    }
    expect(evaluation.criteria.every((criterion) => criterion.status === 'pass')).toBe(true);
    expect(evaluation.verdict).toBe('match');
    expect(evaluation.score).toBe(100);
  });

  it('reports a criterion as unknown when the company has no data for it', () => {
    const icp = createIcp(FULL_ICP);
    const bare = {
      ...(FULL_COMPANY as unknown as Record<string, unknown>),
      // The name of the company is data as well, so it says nothing about the
      // business model either.
      name: 'Acme Software',
      employeeCount: null,
      revenueEstimate: null,
      fundingStage: null,
      companyStatus: null,
      technologies: [],
      description: null,
      subIndustry: null,
    } as never;
    const evaluation = evaluateCompany(bare, icp, null, null);
    expect(byKey(evaluation.criteria, 'companySize')?.status).toBe('unknown');
    expect(byKey(evaluation.criteria, 'revenue')?.status).toBe('unknown');
    expect(byKey(evaluation.criteria, 'fundingStage')?.status).toBe('unknown');
    expect(byKey(evaluation.criteria, 'companyStage')?.status).toBe('unknown');
    expect(byKey(evaluation.criteria, 'technology')?.status).toBe('unknown');
    expect(byKey(evaluation.criteria, 'businessModel')?.status).toBe('unknown');
    // The keywords are read from what the company says about itself, and a
    // name alone says very little.
    expect(byKey(evaluation.criteria, 'keywords')?.status).toBe('unknown');
    // The company is not a failure, it is a company nobody measured.
    expect(evaluation.verdict).toBe('needs_more_data');
    expect(evaluation.failed).toBe(0);
    expect(evaluation.unknown).toBeGreaterThan(0);
  });

  it('reads the business model from the industry below the main one', () => {
    const icp = createIcp(FULL_ICP);
    // A source that names a company a SaaS company has said what the
    // business model is, even when the company writes nothing else.
    const named = {
      ...(FULL_COMPANY as unknown as Record<string, unknown>),
      description: null,
      subIndustry: 'SaaS',
    } as never;
    expect(byKey(companyCriteria(named, icp, {}), 'businessModel')?.status).toBe('pass');
  });

  it('matches a funding stage that is written differently', () => {
    const icp = createIcp(FULL_ICP);

    // Apollo writes "Series A", a profile may store "series_a".
    const snake = { ...(FULL_COMPANY as unknown as Record<string, unknown>), fundingStage: 'series_a' } as never;
    expect(byKey(companyCriteria(snake, icp, {}), 'fundingStage')?.status).toBe('pass');

    // "Pre-Seed" is not "Seed".
    const seedProfile = createIcp({ ...(FULL_ICP as unknown as Record<string, unknown>), fundingStage: 'Seed' } as never);
    const preSeed = { ...(FULL_COMPANY as unknown as Record<string, unknown>), fundingStage: 'Pre-Seed' } as never;
    expect(byKey(companyCriteria(preSeed, seedProfile, {}), 'fundingStage')?.status).toBe('fail');
  });

  it('says why a criterion is unknown', () => {
    const icp = createIcp(FULL_ICP);
    const bare = { ...(FULL_COMPANY as unknown as Record<string, unknown>), employeeCount: null } as never;
    const criteria = companyCriteria(bare, icp, {});
    const size = byKey(criteria, 'companySize');
    expect(size?.status).toBe('unknown');
    expect(size?.reason).toContain('employee count');
  });

  it('fails a company that breaks an exclusion rule', () => {
    const icp = createIcp(FULL_ICP);
    const agency = { ...(FULL_COMPANY as unknown as Record<string, unknown>), industry: 'Marketing agency' } as never;
    const evaluation = evaluateCompany(agency, icp, FULL_CONTACT, { count: 1, types: ['hiring_expansion'], bestPriority: 80 });
    expect(byKey(evaluation.criteria, 'excludedIndustries')?.status).toBe('fail');
    expect(evaluation.verdict).toBe('no_match');
    expect(evaluation.excludedReason).toContain('marketing agency');
  });

  it('fails a company that is outside the employee range', () => {
    const icp = createIcp(FULL_ICP);
    const big = { ...(FULL_COMPANY as unknown as Record<string, unknown>), employeeCount: 5000 } as never;
    const evaluation = evaluateCompany(big, icp, FULL_CONTACT, { count: 1, types: ['hiring_expansion'], bestPriority: 80 });
    expect(byKey(evaluation.criteria, 'companySize')?.status).toBe('fail');
    expect(evaluation.verdict).toBe('no_match');
  });

  it('judges a person by the role, the seniority, the department and the type', () => {
    const icp = createIcp(FULL_ICP);
    const criteria = contactCriteria(FULL_CONTACT, FULL_COMPANY, icp, {});
    expect(byKey(criteria, 'decisionMakerRole')?.status).toBe('pass');
    expect(byKey(criteria, 'seniority')?.status).toBe('pass');
    expect(byKey(criteria, 'department')?.status).toBe('pass');
    expect(byKey(criteria, 'decisionMakerType')?.status).toBe('pass');
    expect(byKey(criteria, 'contactLocation')?.status).toBe('pass');
    expect(byKey(criteria, 'excludedJobTitles')?.status).toBe('pass');
  });

  it('fails a person whose title is excluded', () => {
    const icp = createIcp(FULL_ICP);
    const intern = { ...(FULL_CONTACT as unknown as Record<string, unknown>), jobTitle: 'Sales Intern' } as never;
    const criteria = contactCriteria(intern, FULL_COMPANY, icp, {});
    expect(byKey(criteria, 'excludedJobTitles')?.status).toBe('fail');
  });

  it('reads the decision-maker type from the seniority', () => {
    expect(decisionMakerTypeFor({ seniority: 'founder' } as never)).toBe('economic_buyer');
    expect(decisionMakerTypeFor({ seniority: 'c_suite' } as never)).toBe('economic_buyer');
    expect(decisionMakerTypeFor({ seniority: 'vp' } as never)).toBe('champion');
    expect(decisionMakerTypeFor({ seniority: 'manager' } as never)).toBe('influencer');
    expect(decisionMakerTypeFor({ jobTitle: null } as never)).toBeNull();
  });

  it('keeps a criterion that is not configured out of the score', () => {
    const icp = createIcp({ name: 'only an industry' } as never);
    const evaluation = evaluateCompany(FULL_COMPANY, icp, null, null);
    expect(evaluation.criteria.length).toBe(0);
    expect(evaluation.verdict).toBe('match');
  });

  it('gives a criterion that could not be judged no points, but does not call it a failure', () => {
    const icp = createIcp(FULL_ICP);
    const bare = { ...(FULL_COMPANY as unknown as Record<string, unknown>), employeeCount: null } as never;
    const evaluation = evaluateCompany(bare, icp, FULL_CONTACT, { count: 1, types: ['hiring_expansion'], bestPriority: 80 });
    // The weight of the criterion that is unknown is in the denominator, so a
    // company with missing data cannot outrank a measured one.
    const possible = evaluation.criteria
      .filter((criterion) => criterion.status !== 'not_configured')
      .reduce((total, criterion) => total + criterion.weight, 0);
    const earned = evaluation.criteria
      .filter((criterion) => criterion.status === 'pass')
      .reduce((total, criterion) => total + criterion.weight, 0);
    expect(evaluation.score).toBe(Math.round((earned / possible) * 100));
    expect(evaluation.score).toBeLessThan(100);
    expect(byKey(evaluation.criteria, 'companySize')?.status).toBe('unknown');
    expect(evaluation.failed).toBe(0);
  });
});
