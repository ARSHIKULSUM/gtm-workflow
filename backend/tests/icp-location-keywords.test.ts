import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let contactCriteria: typeof import('../src/modules/icp/criteria.js').contactCriteria;
let companyCriteria: typeof import('../src/modules/icp/criteria.js').companyCriteria;

beforeAll(async () => {
  runMigrations();
  ({ contactCriteria, companyCriteria } = await import('../src/modules/icp/criteria.js'));
});

const company = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'cmp_test',
    name: 'Acme',
    industry: 'Software',
    subIndustry: 'SaaS',
    description: 'A software company for teams',
    products: null,
    targetCustomers: null,
    country: 'United States',
    state: 'California',
    city: 'San Francisco',
    ...overrides,
  }) as never;

const contact = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'con_test',
    companyId: 'cmp_test',
    fullName: 'Ada Lovelace',
    jobTitle: 'VP of Sales',
    seniority: 'vp',
    department: 'sales',
    location: null,
    ...overrides,
  }) as never;

const icp = (overrides: Record<string, unknown> = {}) =>
  ({ contactLocation: 'United States', keywords: ['saas'], ...overrides }) as never;

function locationCriterion(companyOverrides: Record<string, unknown> = {}, icpOverrides: Record<string, unknown> = {}) {
  const out = contactCriteria(contact(), company(companyOverrides), icp(icpOverrides), {});
  return out.find((criterion) => criterion.key === 'contactLocation')!;
}

function keywordCriterion(companyOverrides: Record<string, unknown> = {}, keywords: string[] = ['saas']) {
  const out = companyCriteria(company(companyOverrides), icp({ keywords }), {}, null);
  return out.find((criterion) => criterion.key === 'keywords')!;
}

describe('contact location', () => {
  it('reads a country from the country of the company, not from the city of it', () => {
    const criterion = locationCriterion();
    expect(criterion.status).toBe('pass');
    expect(criterion.observed).toBe('United States');
  });

  it('reads the country of the company when it is written in another name', () => {
    expect(locationCriterion({ country: 'USA' }).status).toBe('pass');
    expect(locationCriterion({ country: 'United States of America' }).status).toBe('pass');
  });

  it('fails a contact that is in another country', () => {
    const criterion = locationCriterion({ country: 'Canada', state: null, city: 'Toronto' });
    expect(criterion.status).toBe('fail');
    expect(criterion.observed).toBe('Canada');
  });

  it('does not fail a contact whose country is unknown', () => {
    const criterion = locationCriterion({ country: null, state: null });
    expect(criterion.status).toBe('unknown');
  });

  it('still reads a state and a city as themselves', () => {
    expect(locationCriterion({}, { contactLocation: 'California' }).status).toBe('pass');
    expect(locationCriterion({}, { contactLocation: 'San Francisco' }).status).toBe('pass');
    expect(locationCriterion({}, { contactLocation: 'Berlin' }).status).toBe('fail');
  });

  it('reads the place of the contact when it names the country', () => {
    const out = contactCriteria(contact({ location: 'Toronto, Canada' }), company({ country: 'Canada', state: null, city: 'Toronto' }), icp(), {});
    const criterion = out.find((c) => c.key === 'contactLocation')!;
    expect(criterion.status).toBe('fail');
  });
});

describe('keywords', () => {
  it('passes a company that says the word', () => {
    const criterion = keywordCriterion({ description: 'We sell a SaaS platform for revenue teams' });
    expect(criterion.status).toBe('pass');
  });

  it('does not fail a company that never says the word', () => {
    const criterion = keywordCriterion({ description: 'We build tools for sales teams', subIndustry: null });
    expect(criterion.status).toBe('unknown');
    expect(criterion.reason).toContain('not proof');
  });

  it('is unknown when the company says nothing about itself', () => {
    const criterion = keywordCriterion({ description: null, products: null, targetCustomers: null });
    expect(criterion.status).toBe('unknown');
  });
});
