import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';

let qualifyContact: typeof import('../src/modules/qualification/qualification.js').qualifyContact;

const ICP_ID = 'icp_part2_feedback';
const COMPANY_ID = 'cmp_part2_feedback';
const CONTACT_ID = 'con_part2_feedback';
const SIGNAL_ID = 'sig_part2_feedback';
const DUPLICATE_SIGNAL_ID = 'sig_part2_feedback_dup';

beforeAll(async () => {
  runMigrations();
  ({ qualifyContact } = await import('../src/modules/qualification/qualification.js'));

  clearFixtures();

  const now = new Date().toISOString();
  db.insert(schema.icpProfiles)
    .values({
      id: ICP_ID,
      name: 'Part 2 feedback ICP',
      industry: 'B2B SaaS',
      country: 'United States',
      employeeMin: 20,
      employeeMax: 200,
      technologies: ['HubSpot'],
      targetJobTitles: ['VP of Sales'],
      excludedIndustries: [],
      excludedCompanyTypes: [],
      excludedJobTitles: [],
      buyingSignals: [],
      weights: {},
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.companies)
    .values({
      id: COMPANY_ID,
      name: 'Northwind Robotics',
      website: 'https://northwind.example',
      domain: 'northwind.example',
      normalizedDomain: 'northwind.example',
      normalizedName: 'northwind robotics',
      industry: 'B2B SaaS',
      description: 'Robotics software for factories.',
      country: 'United States',
      employeeCount: 80,
      technologies: ['HubSpot'],
      discoverySource: 'test',
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'enriched',
    })
    .run();
  db.insert(schema.contacts)
    .values({
      id: CONTACT_ID,
      companyId: COMPANY_ID,
      firstName: 'Ada',
      lastName: 'Lovelace',
      fullName: 'Ada Lovelace',
      normalizedFullName: 'ada lovelace',
      jobTitle: 'VP of Sales',
      seniority: 'vp',
      email: 'ada@northwind.example',
      emailVerificationStatus: 'found_publicly',
      discoverySource: 'test',
      discoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'enriched',
    })
    .run();
});

afterAll(() => {
  clearFixtures();
});

/** Remove only this file's rows so the shared test database stays clean. */
function clearFixtures(): void {
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.id, SIGNAL_ID)).run();
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.id, DUPLICATE_SIGNAL_ID)).run();
  db.delete(schema.contacts).where(eq(schema.contacts.id, CONTACT_ID)).run();
  db.delete(schema.companies).where(eq(schema.companies.id, COMPANY_ID)).run();
  db.delete(schema.icpProfiles).where(eq(schema.icpProfiles.id, ICP_ID)).run();
}

function addSignal(priority: number): void {
  const now = new Date().toISOString();
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.id, SIGNAL_ID)).run();
  db.insert(schema.buyingSignals)
    .values({
      id: SIGNAL_ID,
      companyId: COMPANY_ID,
      contactId: CONTACT_ID,
      signalType: 'hiring_expansion',
      title: 'Hiring seven revenue-facing roles',
      description: 'The company publishes seven open revenue-facing positions.',
      evidence: 'Open positions: Sales Development Representative; Account Executive',
      sourceUrl: 'https://northwind.example/blog/hiring',
      sourceTitle: 'Northwind is hiring seven SDRs',
      publishedAt: '2026-05-20',
      discoveredAt: now,
      interpretation: 'The company may be expanding its revenue organisation.',
      relevanceScore: 90,
      recencyScore: 100,
      evidenceQuality: 90,
      confidence: 92,
      priorityScore: priority,
      status: 'new',
      aiStatus: 'not_requested',
      createdAt: now,
    })
    .run();
}

function addDuplicateSignal(priority: number): void {
  const now = new Date().toISOString();
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.id, DUPLICATE_SIGNAL_ID)).run();
  db.insert(schema.buyingSignals)
    .values({
      id: DUPLICATE_SIGNAL_ID,
      companyId: COMPANY_ID,
      contactId: CONTACT_ID,
      signalType: 'hiring_expansion',
      title: 'Hiring seven revenue-facing roles',
      description: 'The company publishes seven open revenue-facing positions.',
      evidence: 'Open positions: Sales Development Representative; Account Executive',
      sourceUrl: 'https://northwind.example/blog/hiring',
      sourceTitle: 'Northwind is hiring seven SDRs',
      publishedAt: '2026-05-20',
      discoveredAt: now,
      interpretation: 'The company may be expanding its revenue organisation.',
      relevanceScore: 90,
      recencyScore: 100,
      evidenceQuality: 90,
      confidence: 92,
      priorityScore: priority,
      status: 'new',
      aiStatus: 'not_requested',
      createdAt: now,
    })
    .run();
}

describe('qualification reads the buying signals detected in Part 2', () => {
  it('does not award the buying signal component before the research ran', async () => {
    const result = await qualifyContact(CONTACT_ID, ICP_ID);
    const component = result.components.find((c) => c.key === 'buyingSignal');
    expect(component?.missing).toBe(true);
    expect(component?.earned).toBe(0);
  });

  it('awards the component once a signal is stored for the contact', async () => {
    addSignal(93);
    const result = await qualifyContact(CONTACT_ID, ICP_ID);
    const component = result.components.find((c) => c.key === 'buyingSignal');
    expect(component?.missing).toBe(false);
    expect(component!.earned).toBeGreaterThan(0);
    expect(component!.reason).toContain('buying signal');
  });

  it('counts the same signal detected twice only once', async () => {
    addSignal(93);
    addDuplicateSignal(93);
    const result = await qualifyContact(CONTACT_ID, ICP_ID);
    const component = result.components.find((c) => c.key === 'buyingSignal');
    expect(component!.reason).toContain('1 buying signal(s)');
    db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.id, DUPLICATE_SIGNAL_ID)).run();
  });

  it('ignores a signal a human dismissed', async () => {
    db.update(schema.buyingSignals)
      .set({ status: 'dismissed' })
      .where(eq(schema.buyingSignals.id, SIGNAL_ID))
      .run();
    const result = await qualifyContact(CONTACT_ID, ICP_ID);
    const component = result.components.find((c) => c.key === 'buyingSignal');
    expect(component?.missing).toBe(true);
    expect(component?.earned).toBe(0);
  });
});
