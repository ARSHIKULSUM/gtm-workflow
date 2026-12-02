import { beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';
import { eq } from 'drizzle-orm';

beforeAll(() => {
  runMigrations();
});

describe('field level evidence and conflict handling', () => {
  it('stores source, url, confidence and verification status per field', async () => {
    const { recordFieldEvidence, listFieldEvidence } = await import('../src/modules/verification/field-store.js');
    const companyId = 'cmp_evidence_test';
    db.insert(schema.companies)
      .values({ id: companyId, name: 'Evidence Co', createdAt: new Date().toISOString(), lastUpdatedAt: new Date().toISOString() })
      .run();

    recordFieldEvidence('company', companyId, [
      { field: 'industry', value: 'B2B SaaS', source: 'company_website', sourceUrl: 'https://acme.com/about' },
    ]);
    const evidence = listFieldEvidence('company', companyId);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.field).toBe('industry');
    expect(evidence[0]?.source).toBe('company_website');
    expect(evidence[0]?.sourceUrl).toBe('https://acme.com/about');
    expect(evidence[0]?.confidence).toBeGreaterThan(0);
  });

  it('keeps both values when two sources disagree and marks the field conflicting', async () => {
    const { recordFieldEvidence, listFieldEvidence } = await import('../src/modules/verification/field-store.js');
    const companyId = 'cmp_conflict_test';
    db.insert(schema.companies)
      .values({ id: companyId, name: 'Conflict Co', createdAt: new Date().toISOString(), lastUpdatedAt: new Date().toISOString() })
      .run();
    recordFieldEvidence('company', companyId, [
      { field: 'employeeCount', value: 120, source: 'company_website' },
    ]);
    const outcome = recordFieldEvidence('company', companyId, [
      { field: 'employeeCount', value: 400, source: 'wikipedia' },
    ]);
    expect(outcome[0]?.conflict).toBe(true);
    const evidence = listFieldEvidence('company', companyId);
    expect(evidence.length).toBeGreaterThanOrEqual(2);
    expect(evidence.some((row) => row.verificationStatus === 'conflicting')).toBe(true);
  });

  it('does not overwrite a stronger value with a weaker one', async () => {
    const { recordFieldEvidence, listFieldEvidence } = await import('../src/modules/verification/field-store.js');
    const companyId = 'cmp_strong_test';
    db.insert(schema.companies)
      .values({ id: companyId, name: 'Strong Co', createdAt: new Date().toISOString(), lastUpdatedAt: new Date().toISOString() })
      .run();
    recordFieldEvidence('company', companyId, [
      { field: 'description', value: 'Official description from the company website', source: 'company_website' },
    ]);
    recordFieldEvidence('company', companyId, [
      { field: 'description', value: 'weak guess', source: 'predicted', method: 'predicted' },
    ]);
    const current = listFieldEvidence('company', companyId).filter((row) => row.isCurrent);
    expect(current[0]?.value).toBe('Official description from the company website');
  });
});

describe('deduplication', () => {
  it('matches a company by normalised domain', async () => {
    const { upsertCompany } = await import('../src/modules/dedupe/dedupe.js');
    const first = upsertCompany({ name: 'Acme Inc', domain: 'https://www.acme.com/pricing', website: null, country: 'United States' }, 'test');
    expect(first.action).toBe('created');
    const second = upsertCompany({ name: 'Acme Corporation', domain: 'acme.com', website: null, country: 'United States' }, 'test');
    expect(second.action).toBe('matched');
    expect(second.keptId).toBe(first.id);
  });

  it('does not merge two people that only share a name', async () => {
    const { upsertContact } = await import('../src/modules/dedupe/dedupe.js');
    const companyId = 'cmp_dedupe_test';
    db.insert(schema.companies)
      .values({ id: companyId, name: 'Dedupe Co', createdAt: new Date().toISOString(), lastUpdatedAt: new Date().toISOString() })
      .run();
    const first = upsertContact({ fullName: 'Alex Smith', email: null, profileUrl: null, companyId, jobTitle: 'VP of Sales', location: null }, 'test');
    expect(first.action).toBe('created');
    const second = upsertContact({ fullName: 'Alex Smith', email: null, profileUrl: null, companyId, jobTitle: 'Designer', location: null }, 'test');
    expect(second.action).toBe('skipped');
  });

  it('merges contacts that share an email address', async () => {
    const { upsertContact } = await import('../src/modules/dedupe/dedupe.js');
    const companyId = 'cmp_dedupe_test';
    const first = upsertContact({ fullName: 'Robin Lee', email: 'robin@example.com', profileUrl: null, companyId, jobTitle: null, location: null }, 'test');
    expect(first.action).toBe('created');
    const second = upsertContact({ fullName: 'Robin Lee', email: 'robin@example.com', profileUrl: null, companyId, jobTitle: null, location: null }, 'test');
    expect(second.action).toBe('matched');
  });
});
