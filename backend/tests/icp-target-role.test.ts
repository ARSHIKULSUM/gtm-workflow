import { describe, expect, it, beforeAll } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';

let contactCriteria: typeof import('../src/modules/icp/criteria.js').contactCriteria;

beforeAll(async () => {
  runMigrations();
  ({ contactCriteria } = await import('../src/modules/icp/criteria.js'));
});

const company = {
  id: 'cmp_role',
  name: 'Acme',
  country: 'United States',
  state: 'California',
  city: 'San Francisco',
} as never;

const icp = { targetJobTitles: ['CEO', 'VP of Sales', 'Chief Revenue Officer'] } as never;

function roleCriterion(jobTitle: string) {
  const contact = { id: 'con_role', companyId: 'cmp_role', fullName: 'Ada Lovelace', jobTitle, seniority: 'vp', department: 'sales' } as never;
  const out = contactCriteria(contact, company, icp, {});
  return out.find((criterion) => criterion.key === 'decisionMakerRole')!;
}

describe('the target role of a contact', () => {
  it('reads the long name of a role as the abbreviation', () => {
    const criterion = roleCriterion('Chief Executive Officer');
    expect(criterion.status).toBe('pass');
    expect(criterion.reason).toContain('target roles');
  });

  it('fails a title of another function', () => {
    expect(roleCriterion('VP of Engineering').status).toBe('fail');
  });

  it('does not fail a title it cannot read', () => {
    const criterion = roleCriterion('Co-FounderA former U.S');
    expect(criterion.status).toBe('unknown');
    expect(criterion.reason).toContain('does not name a role');
  });

  it('does not judge a contact without a title', () => {
    expect(roleCriterion('').status).toBe('unknown');
    expect(roleCriterion('   ').status).toBe('unknown');
  });
});
