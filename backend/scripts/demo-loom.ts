/**
 * Loom demo: the GTM service pipeline end to end on real public data.
 *
 * Usage:
 *   npm run demo:loom -w backend
 *   npm run demo:loom -w backend -- --lead callminer.com
 *
 * The script does what a user does in the dashboard, in the same order:
 *
 *   1. it configures the business: the ICP (who to sell to) and the product
 *      profile (what is being sold),
 *   2. Part 1 enrichment, people discovery and qualification score the lead,
 *   3. Part 2 research runs on the qualified lead and detects buying signals,
 *   4. the outreach generator writes a personalised draft and a human
 *      approves it.
 *
 * Nothing is faked. Every number printed here comes from the database and
 * every source keeps its URL.
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '../src/database/client.js';
import { runMigrations } from '../src/database/migrate.js';
import { logger } from '../src/utils/logger.js';
import { newId } from '../src/utils/ids.js';
import { normalizeDomain } from '../src/utils/domain.js';
import { normalizeCompanyName } from '../src/utils/text.js';
import { createIcp, listIcps, updateIcp } from '../src/modules/icp/icp.service.js';
import { createProduct, listProducts, updateProduct } from '../src/modules/product/product.service.js';
import { discoverPeople } from '../src/modules/discovery/people-discovery.js';
import { enrichCompany, enrichContact } from '../src/modules/enrichment/enrichment.js';
import { qualifyContact } from '../src/modules/qualification/qualification.js';
import { researchContact } from '../src/modules/research/agent.js';
import { generateDraft } from '../src/modules/outreach/generator.js';
import { approveDraft } from '../src/modules/outreach/approvals.js';

const log = logger.child('demo-loom');

const ICP_NAME = 'B2B SaaS - United States (20-500 employees)';
const PRODUCT_NAME = 'Evidence-led outbound';

/**
 * The accounts used in the recording. CallMiner is a revenue intelligence
 * platform with 267 employees and a Chief Revenue Officer that the system can
 * verify from public sources. Customer.io is hiring five revenue roles, which
 * is exactly what the research engine is there to find.
 */
const ACCOUNTS = [
  { domain: 'callminer.com', name: 'CallMiner', wikipediaUrl: 'https://en.wikipedia.org/wiki/CallMiner' },
  { domain: 'customer.io', name: 'Customer.io', wikipediaUrl: null },
];

function arg(name: string): string | null {
  const index = process.argv.indexOf('--' + name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : null;
}

function heading(text: string): void {
  process.stdout.write('\n=== ' + text + ' ===\n');
}

function line(label: string, value: string): void {
  process.stdout.write('  ' + label.padEnd(24) + value + '\n');
}

/** The ICP and the product profile are the business definition. */
function ensureBusinessSetup() {
  heading('1. Business setup');

  const icpInput = {
    name: ICP_NAME,
    description:
      'B2B SaaS companies in the United States with 20-500 people. The buyer is the person who owns the revenue number.',
    industry: 'software',
    subIndustry: 'saas',
    country: 'United States',
    employeeMin: 20,
    employeeMax: 500,
    // No technology filter: the stack detected on a website is not evidence of
    // the sales tooling inside the company, so it must not decide a fit.
    technologies: [],
    keywords: ['saas', 'software', 'b2b'],
    excludedIndustries: ['consulting', 'marketing agency', 'advertising agency'],
    excludedCompanyTypes: ['agency'],
    targetJobTitles: [
      'VP of Sales',
      'Chief Revenue Officer',
      'CRO',
      'Head of Growth',
      'Head of Revenue Operations',
      'VP of Marketing',
      'CEO',
      'Founder',
      'Co-Founder',
      'President',
    ],
    seniorityLevels: ['c_suite', 'founder', 'vp'],
    departments: ['sales', 'revenue', 'growth', 'operations'],
  };

  const existingIcp = listIcps().find((row) => row.name === ICP_NAME);
  const icp = existingIcp ? updateIcp(existingIcp.id, icpInput)! : createIcp(icpInput);
  for (const other of listIcps()) {
    if (other.id !== icp.id && other.isActive) updateIcp(other.id, { isActive: false } as never);
  }
  line('ICP profile', icp.name + ' (' + icp.id + ')');
  line('ICP criteria', (icp.industry ?? '-') + ' / ' + (icp.country ?? '-') + ' / ' + icp.employeeMin + '-' + icp.employeeMax + ' employees');
  line('ICP buyer titles', (icp.targetJobTitles ?? []).join(', '));

  const productInput = {
    name: PRODUCT_NAME,
    description:
      'A GTM service for B2B SaaS companies: the accounts that are about to need outbound, and the first email written from their own public news.',
    targetCustomer: 'B2B SaaS companies, 20-500 employees, in the United States',
    useCases: [
      'find the accounts that are about to need outbound',
      'write a personalised first email from public signals',
      'hand a human a review queue instead of a send button',
    ],
    problemsSolved: [
      'lists built from unreliable scraped data',
      'generic outbound that gets ignored',
      'no evidence behind why an account is on the list',
    ],
    keyBenefits: [
      'every account cites its own hiring or funding news',
      'the contact email is labelled predicted or verified, never guessed silently',
      'a human approves every message',
    ],
    differentiators: [
      'a source URL on every field and every claim',
      'buying signals are hypotheses with evidence, not invented pain points',
      'the system never sends on its own',
    ],
    valueProposition:
      'I find the accounts that are about to need outbound and write the first email from their own public news.',
    preferredCta: 'Worth 20 minutes to see what it would look like for your pipeline?',
    brandVoice: 'direct, specific, no hype',
    emailTone: 'concise, one problem, low friction ask',
  };

  const existingProduct = listProducts().find((row) => row.name === PRODUCT_NAME);
  const product = existingProduct ? updateProduct(existingProduct.id, productInput) : createProduct(productInput);
  for (const other of listProducts()) {
    if (other.id !== product.id && other.isActive) updateProduct(other.id, { isActive: false });
  }
  line('product profile', product.name + ' (' + product.id + ')');
  line('value proposition', product.valueProposition ?? '-');

  return { icp, product };
}

/** Add the account the way a user would: by domain, before any enrichment. */
function ensureCompany(domain: string, name: string, wikipediaUrl: string | null): typeof schema.companies.$inferSelect {
  const existing = db.select().from(schema.companies).all().find((row) => row.domain === domain);
  if (existing) return existing;
  const now = new Date().toISOString();
  const id = newId('cmp');
  db.insert(schema.companies)
    .values({
      id,
      name,
      website: 'https://' + domain,
      domain,
      normalizedDomain: normalizeDomain(domain),
      normalizedName: normalizeCompanyName(name),
      technologies: [],
      discoverySource: wikipediaUrl ? 'wikipedia' : 'manual',
      discoverySourceUrl: wikipediaUrl,
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'discovered',
    })
    .run();
  return db.select().from(schema.companies).where(eq(schema.companies.id, id)).get()!;
}

interface LeadRow {
  domain: string;
  company: string;
  contactId: string;
  name: string;
  title: string;
  email: string | null;
  score: number;
  category: string;
}

async function main(): Promise<void> {
  runMigrations();

  const { icp, product } = ensureBusinessSetup();
  const leadDomain = arg('lead');

  heading('2. Part 1 - enrichment, people discovery and qualification');
  const results: LeadRow[] = [];

  for (const account of ACCOUNTS) {
    const company = ensureCompany(account.domain, account.name, account.wikipediaUrl);
    await enrichCompany(company.id);
    await discoverPeople({ companyId: company.id, icpId: icp.id });

    const contacts = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, company.id)).all();
    for (const contact of contacts.slice(0, 4)) {
      await enrichContact(contact.id);
      const refreshed = db.select().from(schema.contacts).where(eq(schema.contacts.id, contact.id)).get();
      const qualification = await qualifyContact(contact.id, icp.id);
      const email = refreshed?.email ?? null;
      const row =
        (company.name + ' [' + company.domain + ']').padEnd(34) +
        ' emps=' + String(company.employeeCount ?? '?').padEnd(5) +
        ' | ' + (refreshed?.fullName ?? '?').padEnd(22) +
        ' ' + String(refreshed?.jobTitle ?? '?').padEnd(24) +
        ' | ' + String(qualification.score).padStart(3) + '/100 ' + qualification.category.padEnd(12) +
        ' | ' + (email ?? 'no email');
      process.stdout.write('  ' + row + '\n');
      results.push({
        domain: account.domain,
        company: company.name,
        contactId: contact.id,
        name: refreshed?.fullName ?? '',
        title: refreshed?.jobTitle ?? '',
        email,
        score: qualification.score,
        category: qualification.category,
      });
    }
  }

  heading('3. Part 2 - research, draft and approval');
  const targets = results
    .filter((row) => row.email)
    .filter((row) => (leadDomain ? row.domain === leadDomain : true))
    .sort((a, b) => {
      if (a.category === 'qualified' && b.category !== 'qualified') return -1;
      if (b.category === 'qualified' && a.category !== 'qualified') return 1;
      return b.score - a.score;
    });

  for (const target of targets) {
    const forced = target.category !== 'qualified';
    process.stdout.write('\n--- ' + target.company + ': ' + target.name + ' (' + target.title + ') ---\n');
    line('email', target.email ?? 'none');
    line('ICP score', target.score + '/100 (' + target.category + ')');
    if (forced) line('research mode', 'forced - the account is pending, so the research was started by hand');

    const started = Date.now();
    const result = await researchContact({ contactId: target.contactId, force: forced });
    line('providers used', result.providers.join(', ') || 'none');
    line('sources retrieved', String(result.sources));
    line('buying signals', String(result.signals));
    line('analysis status', result.aiStatus);
    if (result.rejectedUrls.length) line('rejected source urls', result.rejectedUrls.join(', '));
    line('duration', (Date.now() - started) + 'ms');

    const report = db.select().from(schema.researchReports).where(eq(schema.researchReports.id, result.reportId)).get();
    const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.reportId, result.reportId)).all();
    const sources = db.select().from(schema.researchSources).where(eq(schema.researchSources.reportId, result.reportId)).all();

    process.stdout.write('\n--- sources ---\n');
    for (const source of sources.slice(0, 6)) {
      process.stdout.write('  [' + source.sourceType + '] ' + (source.title ?? source.url) + '\n    ' + source.url + '\n');
    }

    process.stdout.write('\n--- buying signals ---\n');
    if (!signals.length) process.stdout.write('  none detected (the system does not invent weak signals)\n');
    for (const signal of signals) {
      process.stdout.write('  ' + signal.signalType + ' - ' + signal.title + '\n');
      process.stdout.write('    evidence: ' + String(signal.evidence ?? '').slice(0, 260) + '\n');
      process.stdout.write('    source:   ' + (signal.sourceUrl ?? '-') + '\n');
      process.stdout.write('    scores:   relevance ' + signal.relevanceScore + ', recency ' + signal.recencyScore + ', evidence ' + signal.evidenceQuality + ', confidence ' + signal.confidence + '\n');
      process.stdout.write('    reading:  ' + String(signal.interpretation ?? '') + '\n');
    }
    if (report?.companySummary) process.stdout.write('\n--- analysis ---\n  ' + report.companySummary + '\n');

    const requalified = await qualifyContact(target.contactId, icp.id);
    const signalComponent = requalified.components.find((component) => component.key === 'buyingSignal');
    line('ICP score after', requalified.score + '/100 (' + requalified.category + ')');
    line('buying signal component', signalComponent ? signalComponent.earned + '/' + signalComponent.weight + ' - ' + signalComponent.reason : 'n/a');
    if (requalified.missingFields.length) line('still missing', requalified.missingFields.join(', '));

    if (!signals.length) {
      process.stdout.write('\n  no buying signal, so no draft is generated. That is intended behaviour.\n');
      continue;
    }

    const draft = await generateDraft({ contactId: target.contactId });
    line('draft quality', draft.quality.score + '/100 (' + draft.generator + ')');
    line('critical failures', draft.quality.criticalFailures.length ? draft.quality.criticalFailures.join('; ') : 'none');
    process.stdout.write('\n--- subject ---\n  ' + draft.subject + '\n');
    process.stdout.write('\n--- body ---\n' + draft.body + '\n');
    process.stdout.write('\n--- quality control ---\n');
    for (const check of draft.quality.checks) {
      process.stdout.write('  ' + (check.passed ? 'PASS' : 'FAIL') + '  ' + check.label + ' - ' + check.detail + '\n');
    }
    process.stdout.write('\n--- sources used ---\n');
    for (const url of draft.sourceUrls) process.stdout.write('  ' + url + '\n');

    const approval = approveDraft(draft.id);
    process.stdout.write('\nhuman approval: ' + (approval.ok ? 'approved (sending stays a manual step)' : 'blocked - ' + approval.reason) + '\n');
  }

  heading('4. Loom numbers');
  line('ICP profile', icp.name);
  line('product profile', product.name);
  line('companies', String(db.select().from(schema.companies).all().length));
  line('contacts', String(db.select().from(schema.contacts).all().length));
  line('research reports', String(db.select().from(schema.researchReports).all().length));
  line('buying signals', String(db.select().from(schema.buyingSignals).all().length));
  line('email drafts', String(db.select().from(schema.emailDrafts).all().length));
  const best = results.filter((row) => row.email).sort((a, b) => b.score - a.score)[0];
  if (best) line('best lead', best.company + ' - ' + best.name + ' - ' + best.score + '/100 (' + best.category + ')');
  process.stdout.write('\nDemo finished.\n');
}

main().catch((err: unknown) => {
  log.error('demo failed', { err: String(err) });
  process.exit(1);
});
