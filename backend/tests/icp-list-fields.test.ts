import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let createIcp: typeof import('../src/modules/icp/icp.service.js').createIcp;
let getIcp: typeof import('../src/modules/icp/icp.service.js').getIcp;
let listIcps: typeof import('../src/modules/icp/icp.service.js').listIcps;
let toSearchCriteria: typeof import('../src/modules/icp/icp.service.js').toSearchCriteria;
let scoreDeterministically: typeof import('../src/modules/qualification/qualification.js').scoreDeterministically;
let db: typeof import('../src/database/client.js').db;
let schema: typeof import('../src/database/client.js').schema;
let sqlite: typeof import('../src/database/client.js').sqlite;

beforeAll(async () => {
  runMigrations();
  ({ createIcp, getIcp, listIcps, toSearchCriteria } = await import('../src/modules/icp/icp.service.js'));
  ({ scoreDeterministically } = await import('../src/modules/qualification/qualification.js'));
  ({ db, schema, sqlite } = await import('../src/database/client.js'));
});

/** What the dashboard form sends: every list field as one comma separated string. */
const DASHBOARD_SUBMISSION = {
  name: 'dashboard submission',
  industry: 'Software',
  subIndustry: 'SaaS',
  country: 'United States',
  employeeMin: 20,
  employeeMax: 200,
  technologies: 'HubSpot, Salesforce',
  keywords: 'saas, b2b software',
  excludedIndustries: 'marketing agency, consulting',
  excludedCompanyTypes: 'consulting company, staffing agency',
  targetJobTitles: 'VP of Sales, Head of Sales, VP of Growth',
  seniorityLevels: 'c_suite, founder, vp, director',
  departments: 'sales, revenue, growth, marketing',
  decisionMakerTypes: 'economic_buyer, champion',
  excludedJobTitles: 'intern, coordinator',
  buyingSignals: ['hiring_sales_team', 'recently_raised_funding'],
} as never;

const company = {
  id: 'cmp_list',
  name: 'Acme SaaS',
  industry: 'Software',
  subIndustry: 'SaaS',
  description: 'A B2B software company that sells to revenue teams',
  employeeCount: 120,
  revenueEstimate: null,
  country: 'United States',
  technologies: ['HubSpot', 'Salesforce'],
} as never;

const contact = {
  id: 'con_list',
  companyId: 'cmp_list',
  fullName: 'Jane Doe',
  jobTitle: 'VP of Sales',
  department: 'sales',
  seniority: 'vp',
  email: null,
} as never;

describe('ICP list fields', () => {
  it('stores the list fields of a dashboard submission as real lists', () => {
    const icp = createIcp(DASHBOARD_SUBMISSION);
    expect(icp.targetJobTitles).toEqual(['VP of Sales', 'Head of Sales', 'VP of Growth']);
    expect(icp.excludedIndustries).toEqual(['marketing agency', 'consulting']);
    expect(icp.technologies).toEqual(['HubSpot', 'Salesforce']);
    expect(icp.keywords).toEqual(['saas', 'b2b software']);
    expect(icp.seniorityLevels).toEqual(['c_suite', 'founder', 'vp', 'director']);
    expect(icp.departments).toEqual(['sales', 'revenue', 'growth', 'marketing']);
    expect(icp.decisionMakerTypes).toEqual(['economic_buyer', 'champion']);
    expect(icp.excludedJobTitles).toEqual(['intern', 'coordinator']);
    expect(icp.excludedCompanyTypes).toEqual(['consulting company', 'staffing agency']);
    expect(icp.buyingSignals).toEqual(['hiring_sales_team', 'recently_raised_funding']);

    // The column itself holds a JSON array, not a JSON string.
    const row = sqlite
      .prepare('SELECT target_job_titles, technologies FROM icp_profiles WHERE id = ?')
      .get(icp.id) as { target_job_titles: string; technologies: string };
    expect(row.target_job_titles).toBe('["VP of Sales","Head of Sales","VP of Growth"]');
    expect(row.technologies).toBe('["HubSpot","Salesforce"]');
  });

  it('repairs a profile that was stored with comma separated strings', () => {
    db.insert(schema.icpProfiles)
      .values({
        id: 'icp_legacy',
        name: 'legacy row',
        technologies: 'HubSpot, Salesforce' as never,
        keywords: 'saas, b2b software' as never,
        excludedIndustries: 'marketing agency, consulting' as never,
        excludedCompanyTypes: 'consulting company' as never,
        targetJobTitles: 'VP of Sales, Head of Sales' as never,
        seniorityLevels: 'c_suite, vp' as never,
        departments: 'sales, growth' as never,
        decisionMakerTypes: 'economic_buyer' as never,
        excludedJobTitles: 'intern' as never,
        buyingSignals: ['hiring_sales_team'] as never,
      })
      .run();

    const stored = sqlite
      .prepare('SELECT target_job_titles FROM icp_profiles WHERE id = ?')
      .get('icp_legacy') as { target_job_titles: string };
    expect(stored.target_job_titles).toBe('"VP of Sales, Head of Sales"');

    const icp = getIcp('icp_legacy');
    expect(icp!.targetJobTitles).toEqual(['VP of Sales', 'Head of Sales']);
    expect(icp!.technologies).toEqual(['HubSpot', 'Salesforce']);
    expect(icp!.excludedIndustries).toEqual(['marketing agency', 'consulting']);

    const listed = listIcps().find((row) => row.id === 'icp_legacy');
    expect(listed!.targetJobTitles).toEqual(['VP of Sales', 'Head of Sales']);
  });

  it('does not spread an exclusion rule into single characters', () => {
    const icp = getIcp('icp_legacy');
    const result = scoreDeterministically(contact, company, icp!);
    expect(result.excludedReason).toBeNull();

    const agency = { ...(company as never as Record<string, unknown>), industry: 'Marketing agency' } as never;
    const excluded = scoreDeterministically(contact, agency, icp!);
    expect(excluded.excludedReason).toContain('marketing agency');
  });

  it('gives the search criteria real lists', () => {
    const criteria = toSearchCriteria(getIcp('icp_legacy')!);
    expect(criteria.keywords).toEqual(['saas', 'b2b software']);
    expect(criteria.technologies).toEqual(['HubSpot', 'Salesforce']);
    expect(criteria.excludedIndustries).toEqual(['marketing agency', 'consulting']);
  });
});
