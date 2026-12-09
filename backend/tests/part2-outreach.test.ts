import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema, sqlite } from '../src/database/client.js';
import { scoreEmailQuality, countWords } from '../src/modules/outreach/quality.js';
import { composeDeterministicDraft, generateDraft } from '../src/modules/outreach/generator.js';
import { approveDraft, exportApprovedDrafts, getDraft, rejectDraft, updateDraft } from '../src/modules/outreach/approvals.js';
import { env } from '../src/config/env.js';
import { createProduct } from '../src/modules/product/product.service.js';

function reset(): void {
  runMigrations();
  sqlite.exec('DELETE FROM email_drafts');
  sqlite.exec('DELETE FROM buying_signals');
  sqlite.exec('DELETE FROM research_sources');
  sqlite.exec('DELETE FROM research_reports');
  sqlite.exec('DELETE FROM product_profiles');
  sqlite.exec('DELETE FROM contacts');
  sqlite.exec('DELETE FROM companies');
  sqlite.exec('DELETE FROM suppression_list');
}

function seed(options: { email?: string | null } = {}): { companyId: string; contactId: string; signalId: string; reportId: string } {
  const now = new Date().toISOString();
  const companyId = 'cmp_part2_test';
  const contactId = 'con_part2_test';
  const reportId = 'rpt_part2_test';
  const signalId = 'sig_part2_test';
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
      headquarters: 'Austin, TX',
      country: 'United States',
      employeeCount: 80,
      technologies: ['Salesforce'],
      discoverySource: 'test',
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'enriched',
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
      seniority: 'vp',
      email: options.email === undefined ? 'ada@northwind.example' : options.email,
      emailVerificationStatus: 'found_publicly',
      profileUrl: 'https://linkedin.com/in/ada',
      discoverySource: 'test',
      discoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'enriched',
    })
    .run();
  db.insert(schema.researchReports)
    .values({
      id: reportId,
      companyId,
      contactId,
      status: 'completed',
      companySummary: 'Northwind Robotics builds robotics software for factories.',
      personSummary: 'VP of Sales responsible for revenue growth.',
      outreachAngle: 'Discuss prospecting efficiency during the sales expansion.',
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
      id: 'src_part2_test',
      reportId,
      companyId,
      contactId,
      provider: 'company_website',
      sourceType: 'news',
      title: 'Northwind is hiring five SDRs',
      url: 'https://northwind.example/blog/hiring',
      publishedAt: '2026-05-20',
      snippet: 'Northwind Robotics is hiring five sales development representatives and two account executives.',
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
      recencyScore: 100,
      evidenceQuality: 90,
      confidence: 92,
      priorityScore: 93,
      status: 'new',
      aiStatus: 'not_requested',
      createdAt: now,
    })
    .run();
  return { companyId, contactId, signalId, reportId };
}

beforeEach(() => {
  reset();
  // The test states its own precondition: no model is configured, so the
  // draft is the rule based one and it says so. Without this the test would
  // depend on the machine it runs on.
  env.MINIMAX_API_KEY = '';
});

describe('email quality control', () => {
  const base = {
    contactEmail: 'ada@northwind.example',
    contactName: 'Ada Lovelace',
    companyName: 'Northwind Robotics',
    productName: 'OpenGTM',
    productTerms: ['prospecting', 'lead sourcing'],
    evidenceText: 'Northwind Robotics is hiring five sales development representatives and two account executives.',
    evidenceUrls: ['https://northwind.example/blog/hiring'],
    validatedUrls: ['https://northwind.example/blog/hiring'],
    researchAgeDays: 2,
    knownSignalTitles: ['Hiring 7 revenue-facing roles'],
  };

  it('passes a well personalised, sourced draft', () => {
    const result = scoreEmailQuality({
      ...base,
      subject: 'Northwind Robotics sales development hiring',
      body:
        'Hi Ada, I noticed Northwind Robotics is hiring five sales development representatives and two account executives. ' +
        'That usually means the team is scaling the process behind it. OpenGTM is built for exactly that step - faster prospecting for teams like yours. ' +
        'Worth a 15-minute look at how this usually works? Best, [Your name]',
    });
    expect(result.checks.filter((check) => check.critical && !check.passed)).toHaveLength(0);
    expect(result.score).toBeGreaterThan(70);
    expect(result.reviewRequired).toBe(true);
  });

  it('fails a generic draft', () => {
    const result = scoreEmailQuality({
      ...base,
      subject: 'Quick question',
      body: 'Hi there, I hope this email finds you well. I wanted to reach out about our industry leading platform that helps teams like yours. Let me know if you are interested. Best regards.',
    });
    const personalization = result.checks.find((check) => check.key === 'personalization_point');
    expect(personalization!.passed).toBe(false);
    expect(result.criticalFailures.length).toBeGreaterThan(0);
  });

  it('fails a draft with an unsupported statistic', () => {
    const result = scoreEmailQuality({
      ...base,
      subject: 'Northwind Robotics hiring five SDRs',
      body:
        'Hi Ada, I saw Northwind Robotics is hiring five sales development representatives and two account executives, ' +
        'and we guarantee a 40% lift in pipeline for teams like yours. Worth a 15 minute look? Best, [Your name]',
    });
    const claims = result.checks.find((check) => check.key === 'no_unsupported_claims');
    expect(claims!.passed).toBe(false);
    expect(claims!.detail).toContain('40%');
  });

  it('fails when a cited URL is not in the research record', () => {
    const result = scoreEmailQuality({
      ...base,
      subject: 'Northwind Robotics hiring five SDRs',
      body: 'Hi Ada, Northwind Robotics is hiring five sales development representatives. Worth a 15 minute look? Best, [Your name]',
      evidenceUrls: ['https://example.com/invented'],
      validatedUrls: [],
    });
    const sourced = result.checks.find((check) => check.key === 'sourced');
    expect(sourced!.passed).toBe(false);
  });

  it('blocks a suppressed contact', () => {
    db.insert(schema.suppressionList)
      .values({ id: 'sup_part2', email: 'ada@northwind.example', reason: 'opt out', source: 'manual', active: true })
      .run();
    const result = scoreEmailQuality({
      ...base,
      subject: 'Northwind Robotics hiring five SDRs',
      body: 'Hi Ada, Northwind Robotics is hiring five sales development representatives. Worth a 15 minute look? Best, [Your name]',
    });
    const optOut = result.checks.find((check) => check.key === 'opt_out');
    expect(optOut!.passed).toBe(false);
  });

  it('counts words', () => {
    expect(countWords('one two three four five')).toBe(5);
  });
});

describe('deterministic draft composer', () => {
  it('embeds the evidence and the source url', () => {
    const draft = composeDeterministicDraft({
      contactName: 'Ada Lovelace',
      companyName: 'Northwind Robotics',
      signalType: 'hiring_expansion',
      signalTitle: 'Hiring 7 revenue-facing roles',
      signalDescription: 'Seven open positions.',
      signalEvidence: 'Open positions: Sales Development Representative; Account Executive',
      signalInterpretation: 'The company may be expanding its revenue organisation.',
      sourceUrl: 'https://northwind.example/blog/hiring',
      sourceTitle: 'Northwind is hiring five SDRs',
      confidence: 92,
      productName: 'OpenGTM',
      valueProposition: 'Evidence backed lead intelligence.',
      keyBenefits: ['faster prospecting'],
      preferredCta: 'Worth a 15-minute look?',
      emailTone: 'concise',
    });
    expect(draft.body).toContain('Sales Development Representative');
    expect(draft.body).toContain('https://northwind.example/blog/hiring');
    expect(draft.body).toContain('OpenGTM');
    expect(draft.subject).toContain('Northwind Robotics');
  });
});

describe('outreach workflow', () => {
  it('generates a labelled draft that stores its sources', async () => {
    seed();
    createProduct({
      name: 'OpenGTM',
      description: 'Lead intelligence',
      keyBenefits: ['faster prospecting'],
      preferredCta: 'Worth a 15-minute look?',
    });

    const result = await generateDraft({ contactId: 'con_part2_test' });
    expect(result.generator).toBe('deterministic');
    expect(result.aiStatus).toBe('no_model');
    expect(result.sourceUrls).toContain('https://northwind.example/blog/hiring');
    expect(result.quality.score).toBeGreaterThan(0);

    const stored = getDraft(result.id);
    expect(stored).toBeDefined();
    expect(stored!.status).toBe('draft');
    expect(stored!.reviewRequired).toBe(true);
    expect(stored!.wordCount).toBeGreaterThan(10);
  });

  it('approves a draft, rejects another one and exports the approved ones', async () => {
    seed();
    createProduct({ name: 'OpenGTM', keyBenefits: ['faster prospecting'] });
    const first = await generateDraft({ contactId: 'con_part2_test' });
    expect(approveDraft(first.id).ok).toBe(true);
    expect(getDraft(first.id)!.status).toBe('approved');

    const second = await generateDraft({ contactId: 'con_part2_test' });
    expect(rejectDraft(second.id, 'not relevant')).toBe(true);
    expect(getDraft(second.id)!.status).toBe('rejected');

    const exported = exportApprovedDrafts();
    expect(exported.count).toBe(1);
    expect(exported.body).toContain('ada@northwind.example');
    expect(exported.body.split('\n')[0]).toContain('draft_id');
  });

  it('refuses to approve a draft for a suppressed contact', async () => {
    seed({ email: 'ada@northwind.example' });
    db.insert(schema.suppressionList)
      .values({ id: 'sup_part2b', email: 'ada@northwind.example', reason: 'opt out', source: 'manual', active: true })
      .run();
    createProduct({ name: 'OpenGTM' });
    const draft = await generateDraft({ contactId: 'con_part2_test' });
    const result = approveDraft(draft.id);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('suppression');
    expect(getDraft(draft.id)!.status).not.toBe('approved');
  });

  it('rescores a draft after a human edit', async () => {
    seed();
    createProduct({ name: 'OpenGTM' });
    const draft = await generateDraft({ contactId: 'con_part2_test' });
    updateDraft(draft.id, { body: 'Hi Ada, worth a chat about Northwind Robotics hiring five SDRs and two account executives? Best, [Your name]' });
    const stored = getDraft(draft.id);
    expect(stored!.qualityScore).toBeGreaterThan(0);
    expect((stored!.qualityChecks ?? []).length).toBeGreaterThan(5);
  });
});

describe('research guardrails', () => {
  it('refuses to research a contact that is not qualified', async () => {
    const { contactId, companyId } = seed();
    db.insert(schema.qualificationScores)
      .values({
        id: 'qual_part2_test',
        contactId,
        companyId,
        score: 42,
        deterministicScore: 42,
        category: 'not_qualified',
        createdAt: new Date().toISOString(),
        isCurrent: true,
      })
      .run();
    const { researchContact } = await import('../src/modules/research/agent.js');
    await expect(researchContact({ contactId })).rejects.toThrow(/not qualified/);
  });
});
