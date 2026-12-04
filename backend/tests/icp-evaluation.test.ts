import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let createIcp: typeof import('../src/modules/icp/icp.service.js').createIcp;
let evaluateProfile: typeof import('../src/modules/icp/evaluation.js').evaluateProfile;
let coverageReport: typeof import('../src/modules/icp/evaluation.js').coverageReport;
let evaluationFor: typeof import('../src/modules/icp/evaluation.js').evaluationFor;
let db: typeof import('../src/database/client.js').db;
let schema: typeof import('../src/database/client.js').schema;

const ICP = {
  name: 'every criterion',
  industry: 'Software',
  country: 'United States',
  employeeMin: 5,
  employeeMax: 200,
  technologies: ['HubSpot'],
  keywords: ['saas'],
  excludedIndustries: ['marketing agency'],
  targetJobTitles: ['VP of Sales'],
  seniorityLevels: ['vp'],
  departments: ['sales'],
  decisionMakerTypes: ['champion'],
} as never;

beforeAll(async () => {
  runMigrations();
  ({ createIcp } = await import('../src/modules/icp/icp.service.js'));
  ({ evaluateProfile, coverageReport, evaluationFor } = await import('../src/modules/icp/evaluation.js'));
  ({ db, schema } = await import('../src/database/client.js'));
});

function addCompany(id: string, values: Record<string, unknown>): void {
  db.insert(schema.companies)
    .values({
      id,
      name: id,
      domain: id + '.com',
      website: 'https://' + id + '.com',
      normalizedDomain: id + '.com',
      normalizedName: id,
      technologies: [],
      ...values,
    } as never)
    .run();
}

describe('the evaluation of a workspace against a profile', () => {
  it('judges every company and keeps the reason', () => {
    addCompany('cmp_eval_match', {
      industry: 'Software',
      country: 'United States',
      employeeCount: 50,
      description: 'A saas company for revenue teams',
      technologies: ['HubSpot'],
    });
    addCompany('cmp_eval_agency', { industry: 'Marketing agency', country: 'United States', employeeCount: 50 });
    addCompany('cmp_eval_unknown', { name: 'Bare Co' });

    const icp = createIcp(ICP);
    const report = evaluateProfile(icp.id);

    expect(report.companies).toBe(3);
    expect(report.matches + report.noMatches + report.needsMoreData).toBe(3);

    // The agency is excluded, the bare company cannot be judged.
    const agency = evaluationFor('cmp_eval_agency', icp.id);
    expect(agency?.verdict).toBe('no_match');
    expect(agency?.excludedReason).toContain('marketing agency');

    const bare = evaluationFor('cmp_eval_unknown', icp.id);
    expect(bare?.verdict).toBe('needs_more_data');
    expect(bare?.unknownCount).toBeGreaterThan(0);

    // The funnel says what every criterion removed.
    const size = report.criteria.find((criterion) => criterion.key === 'companySize');
    expect(size).toBeDefined();
    expect(size?.judged).toBe(2);
    expect(size?.unknown).toBe(1);
    expect(size?.failed).toBe(0);
  });

  it('shows how much of the workspace can be judged at all', () => {
    const icp = createIcp(ICP);
    const coverage = coverageReport(icp.id);
    expect(coverage.companies).toBe(3);
    const size = coverage.criteria.find((criterion) => criterion.key === 'companySize');
    expect(size?.judged).toBe(2);
    expect(size?.unknown).toBe(1);
    expect(size?.unknownReason).toBeTruthy();
  });
});
