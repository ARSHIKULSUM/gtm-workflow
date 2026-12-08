import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema, sqlite } from '../src/database/client.js';
import { generateDraft } from '../src/modules/outreach/generator.js';
import { listDrafts, approveDraft, exportApprovedDrafts } from '../src/modules/outreach/approvals.js';
import { createProduct } from '../src/modules/product/product.service.js';

const companyId = 'cmp_draftlist_test';
const contactId = 'con_draftlist_test';
const reportId = 'rpt_draftlist_test';
const signalId = 'sig_draftlist_test';

function reset(): void {
  runMigrations();
  sqlite.exec('DELETE FROM email_drafts');
  sqlite.exec('DELETE FROM buying_signals');
  sqlite.exec('DELETE FROM research_sources');
  sqlite.exec('DELETE FROM research_reports');
  sqlite.exec('DELETE FROM product_profiles');
  sqlite.exec('DELETE FROM contacts');
  sqlite.exec('DELETE FROM companies');
}

function seed(): void {
  const now = new Date().toISOString();
  db.insert(schema.companies)
    .values({
      id: companyId,
      name: 'Northwind Robotics',
      website: 'https://northwind.example',
      domain: 'northwind.example',
      normalizedDomain: 'northwind.example',
      normalizedName: 'northwind robotics',
      industry: 'Industrial software',
      description: 'Robotics software for factories.',
      employeeCount: 80,
      discoverySource: 'test',
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
    })
    .run();
  db.insert(schema.contacts)
    .values({
      id: contactId,
      companyId,
      firstName: 'Ada',
      lastName: 'Lovelace',
      fullName: 'Ada Lovelace',
      normalizedFullName: 'ada lovelace',
      jobTitle: 'VP of Sales',
      email: 'ada@northwind.example',
      discoverySource: 'test',
      discoveredAt: now,
      lastUpdatedAt: now,
    })
    .run();
  db.insert(schema.researchReports)
    .values({
      id: reportId,
      companyId,
      contactId,
      status: 'completed',
      companySummary: 'Northwind builds robotics software.',
      personSummary: 'VP of Sales.',
      outreachAngle: 'Discuss prospecting efficiency.',
      sourcesCount: 1,
      signalsCount: 1,
      aiStatus: 'no_model',
      providers: ['company_website'],
      createdAt: now,
      completedAt: now,
    })
    .run();
  db.insert(schema.researchSources)
    .values({
      id: 'src_draftlist_test',
      reportId,
      companyId,
      contactId,
      provider: 'company_website',
      sourceType: 'news',
      title: 'Northwind is hiring five SDRs',
      url: 'https://northwind.example/blog/hiring',
      publishedAt: '2026-05-20',
      snippet: 'Northwind Robotics is hiring five sales development representatives.',
      relevance: 0.8,
      retrievedAt: now,
    })
    .run();
  db.insert(schema.buyingSignals)
    .values({
      id: signalId,
      companyId,
      contactId,
      reportId,
      signalType: 'hiring_expansion',
      title: 'Hiring 7 revenue-facing roles',
      description: 'The company publishes seven open revenue-facing positions.',
      evidence: 'Open positions: Sales Development Representative; Account Executive',
      sourceUrl: 'https://northwind.example/blog/hiring',
      sourceTitle: 'Northwind is hiring five SDRs',
      publishedAt: '2026-05-20',
      discoveredAt: now,
      interpretation: 'The company may be expanding its revenue organisation.',
      relevanceScore: 90,
      recencyScore: 90,
      evidenceQuality: 85,
      confidence: 88,
      priorityScore: 89,
      status: 'new',
      createdAt: now,
    })
    .run();
}

describe('the drafts a reviewer sees', () => {
  beforeEach(() => {
    reset();
    seed();
    createProduct({
      name: 'Test product',
      keyBenefits: ['knowing which accounts to work before the week starts'],
      isActive: true,
    });
  });

  it('keeps a replaced draft out of the list', async () => {
    const first = await generateDraft({ contactId });
    const second = await generateDraft({ contactId });
    expect(listDrafts().length).toBe(1);
    expect(listDrafts()[0]?.id).toBe(second.id);
    expect(listDrafts({ includeSuperseded: true }).length).toBe(2);
    expect(listDrafts({ includeSuperseded: true }).map((d) => d.id)).toContain(first.id);
  });

  it('keeps a draft a human approved in the export', async () => {
    const first = await generateDraft({ contactId });
    approveDraft(first.id);
    await generateDraft({ contactId });
    const csv = exportApprovedDrafts();
    expect(csv.count).toBe(1);
    expect(csv.body).toContain('Northwind Robotics');
  });
});
