import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let scoreDeterministically: typeof import('../src/modules/qualification/qualification.js').scoreDeterministically;

beforeAll(async () => {
  runMigrations();
  ({ scoreDeterministically } = await import('../src/modules/qualification/qualification.js'));
});

const icp = {
  id: 'icp_test',
  name: 'test',
  description: null,
  industry: 'B2B SaaS',
  subIndustry: null,
  country: 'United States',
  state: null,
  city: null,
  employeeMin: 20,
  employeeMax: 200,
  revenueMin: null,
  revenueMax: null,
  companyStage: null,
  fundingStage: null,
  businessModel: null,
  technologies: ['HubSpot'],
  keywords: [],
  excludedIndustries: ['marketing agency'],
  excludedCompanyTypes: [],
  targetJobTitles: ['VP of Sales', 'Founder', 'CEO'],
  seniorityLevels: ['c_suite'],
  departments: [],
  decisionMakerTypes: [],
  contactLocation: null,
  excludedJobTitles: ['intern'],
  buyingSignals: [],
  weights: { industry: 20, companySize: 20, geography: 10, revenue: 10, technology: 15, decisionMakerRole: 15, buyingSignal: 10 },
  isActive: true,
  createdAt: '',
  updatedAt: '',
} as never;

const company = {
  id: 'cmp_test',
  name: 'Acme SaaS',
  website: 'https://acme.com',
  domain: 'acme.com',
  normalizedDomain: 'acme.com',
  normalizedName: 'acme saas',
  industry: 'B2B SaaS',
  subIndustry: null,
  description: 'A B2B SaaS company',
  products: null,
  targetCustomers: null,
  headquarters: 'Austin, TX',
  country: 'United States',
  state: 'TX',
  city: 'Austin',
  employeeCount: 120,
  revenueEstimate: null,
  fundingStage: null,
  technologies: ['React', 'HubSpot'],
  linkedinUrl: null,
  careersUrl: null,
  companyStatus: null,
  discoverySource: 'test',
  discoverySourceUrl: null,
  firstDiscoveredAt: '',
  lastUpdatedAt: '',
  enrichmentStatus: 'enriched',
  confidence: 80,
  sizeBucket: null,
  mergedIntoId: null,
  notes: null,
} as never;

const contact = {
  id: 'con_test',
  companyId: 'cmp_test',
  firstName: 'Jane',
  lastName: 'Doe',
  fullName: 'Jane Doe',
  normalizedFullName: 'jane doe',
  jobTitle: 'VP of Sales',
  department: 'sales',
  seniority: 'vp',
  currentCompany: 'Acme SaaS',
  email: null,
  emailVerificationStatus: null,
  emailConfidence: null,
  phone: null,
  phoneSource: null,
  profileUrl: null,
  location: null,
  employmentStatus: null,
  discoverySource: 'test',
  discoverySourceUrl: null,
  discoveredAt: '',
  lastUpdatedAt: '',
  enrichmentStatus: 'enriched',
  confidence: 70,
  mergedIntoId: null,
  notes: null,
} as never;

describe('deterministic ICP scoring', () => {
  it('scores a strong match highly', () => {
    const result = scoreDeterministically(contact, company, icp);
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.excludedReason).toBeNull();
  });

  it('flags missing critical fields instead of assuming a match', () => {
    const unknown = { ...(company as never as Record<string, unknown>), employeeCount: null, industry: null } as never;
    const result = scoreDeterministically(contact, unknown, icp);
    expect(result.missingFields).toContain('employeeCount');
    expect(result.missingFields).toContain('industry');
  });

  it('applies hard exclusions before scoring', () => {
    const agency = { ...(company as never as Record<string, unknown>), industry: 'Marketing agency' } as never;
    const result = scoreDeterministically(contact, agency, icp);
    expect(result.excludedReason).toContain('excluded');
  });

  it('excludes contacts by job title', () => {
    const intern = { ...(contact as never as Record<string, unknown>), jobTitle: 'Sales Intern' } as never;
    const result = scoreDeterministically(intern, company, icp);
    expect(result.excludedReason).toContain('job title');
  });

  it('awards the configured weights', () => {
    const result = scoreDeterministically(contact, company, icp);
    const total = result.components.reduce((sum, component) => sum + component.weight, 0);
    expect(total).toBe(100);
  });
});
