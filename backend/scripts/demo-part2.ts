/**
 * Part 2 end to end demo: research -> buying signals -> personalised draft.
 *
 * Usage:
 *   npm run demo:part2 -w backend -- --domain customer.io
 *   npm run demo:part2 -w backend -- --domain customer.io --name "Customer.io"
 *   npm run demo:part2 -w backend -- --company "Copado" --title "VP of Sales"
 *
 * It works on real public sources: the company website, its blog, its newsroom
 * and its careers pages. Every source keeps its URL.
 *
 * If the company is not in the database yet it is added and enriched with the
 * Part 1 pipeline first, so the demo always runs on real data.
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '../src/database/client.js';
import { runMigrations } from '../src/database/migrate.js';
import { logger } from '../src/utils/logger.js';
import { newId } from '../src/utils/ids.js';
import { normalizeDomain } from '../src/utils/domain.js';
import { normalizeCompanyName } from '../src/utils/text.js';
import { researchContact } from '../src/modules/research/agent.js';
import { generateDraft } from '../src/modules/outreach/generator.js';
import { createProduct, listProducts } from '../src/modules/product/product.service.js';
import { approveDraft } from '../src/modules/outreach/approvals.js';

const log = logger.child('demo-part2');

function arg(name: string): string | null {
  const index = process.argv.indexOf('--' + name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : null;
}

function line(label: string, value: string): void {
  process.stdout.write('  ' + label.padEnd(26) + value + '\n');
}

/** Turn a domain argument into a bare host name. */
function cleanDomain(value: string): string {
  return value.replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim().toLowerCase();
}

/** Add a company the way a user would: by domain, before any enrichment. */
function createCompanyFromDomain(domain: string, name: string | null): typeof schema.companies.$inferSelect {
  // The full host is the safest name for a company that is not in the
  // database yet ("customer.io" -> "Customer.io"). It is refined later by
  // enrichment if the site publishes a better name.
  const label = name ?? domain;
  const displayName = label.charAt(0).toUpperCase() + label.slice(1);
  const now = new Date().toISOString();
  const id = newId('cmp');
  db.insert(schema.companies)
    .values({
      id,
      name: displayName,
      website: 'https://' + domain,
      domain,
      normalizedDomain: normalizeDomain(domain),
      normalizedName: normalizeCompanyName(displayName),
      technologies: [],
      discoverySource: 'manual',
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'discovered',
    })
    .run();
  return db.select().from(schema.companies).where(eq(schema.companies.id, id)).get()!;
}

async function main(): Promise<void> {
  runMigrations();

  const domainArg = arg('domain');
  const domain = domainArg ? cleanDomain(domainArg) : null;
  const companyName = arg('company');
  const title = arg('title') ?? 'VP of Sales';

  let company = db.select().from(schema.companies).all().find((row) =>
    domain
      ? row.domain === domain || row.normalizedDomain === normalizeDomain(domain)
      : companyName
        ? row.name.toLowerCase().includes(companyName.toLowerCase())
        : Boolean(row.domain),
  );

  if (!company && domain) {
    // The company is not in the database yet: add it and let Part 1 fill it in
    // from the public website, exactly like the dashboard does.
    company = createCompanyFromDomain(domain, arg('name'));
    process.stdout.write('Added ' + company.name + ' to the database, running Part 1 company enrichment...\n');
    const { enrichCompany } = await import('../src/modules/enrichment/enrichment.js');
    await enrichCompany(company.id);
    company = db.select().from(schema.companies).where(eq(schema.companies.id, company.id)).get() ?? company;
  }

  if (!company) {
    throw new Error(
      'No matching company in the database. Pass --domain to add one, or run "npm run demo -w backend" first.',
    );
  }

  let contact = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, company.id)).all()[0];
  if (!contact) {
    // No decision-maker yet: run the Part 1 people discovery so the demo works on any company.
    process.stdout.write('No contact for ' + company.name + ' yet, running Part 1 people discovery...\n');
    const { discoverPeople } = await import('../src/modules/discovery/people-discovery.js');
    await discoverPeople({ companyId: company.id });
    contact = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, company.id)).all()[0];
  }
  if (!contact) {
    throw new Error('No decision-maker could be found for ' + company.name + '.');
  }
  if (!contact.jobTitle) {
    db.update(schema.contacts).set({ jobTitle: title }).where(eq(schema.contacts.id, contact.id)).run();
    contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, contact.id)).get() ?? contact;
  }

  // Part 2 consumes enriched contacts, so the contact is enriched first.
  const { enrichContact } = await import('../src/modules/enrichment/enrichment.js');
  await enrichContact(contact.id);
  contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, contact.id)).get() ?? contact;
  if (contact.email) line('contact email', contact.email);
  else line('contact email', 'none published - outreach stays blocked until there is one');

  let product = listProducts().find((row) => row.isActive);
  if (!product) {
    product = createProduct({
      name: 'OpenGTM (demo product)',
      description: 'Lead intelligence that keeps the source of every field, so outreach is based on evidence.',
      targetCustomer: 'B2B sales teams at software companies',
      useCases: ['build a list', 'verify contacts', 'personalise outreach'],
      problemsSolved: ['sales lists built from unreliable data'],
      keyBenefits: ['evidence on every field', 'fewer manual checks before outreach'],
      differentiators: ['field level provenance'],
      preferredCta: 'Worth a 15-minute look at how this works for teams like yours?',
      brandVoice: 'direct, technical, no hype',
      emailTone: 'concise and professional',
    });
    log.info('created a demo product profile', { id: product.id });
  }

  process.stdout.write('\n=== Part 2 research ===\n');
  line('company', company.name + ' - ' + (company.website ?? company.domain ?? ''));
  line('contact', contact.fullName + ' (' + (contact.jobTitle ?? 'no title') + ')');
  line('product', product.name);

  // Qualify the lead first: Part 2 runs on qualified leads.
  const icpRow = db.select().from(schema.icpProfiles).all().find((row) => row.isActive);
  let scoreBefore: number | null = null;
  if (icpRow) {
    const { qualifyContact } = await import('../src/modules/qualification/qualification.js');
    const qualification = await qualifyContact(contact.id, icpRow.id);
    scoreBefore = qualification.score;
    line('ICP profile', icpRow.name);
    line('ICP score before', qualification.score + '/100 (' + qualification.category + ')');
  }

  const started = Date.now();
  const result = await researchContact({ contactId: contact.id, force: true });
  line('providers used', result.providers.join(', ') || 'none');
  line('sources retrieved', String(result.sources));
  line('buying signals', String(result.signals));
  line('analysis status', result.aiStatus);
  if (result.rejectedUrls.length) line('rejected source urls', result.rejectedUrls.join(', '));
  line('duration', (Date.now() - started) + 'ms');

  const report = db.select().from(schema.researchReports).where(eq(schema.researchReports.id, result.reportId)).get();
  const sources = db.select().from(schema.researchSources).where(eq(schema.researchSources.reportId, result.reportId)).all();
  const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.reportId, result.reportId)).all();

  process.stdout.write('\n--- sources ---\n');
  for (const source of sources.slice(0, 12)) {
    process.stdout.write('  [' + source.sourceType + '] ' + (source.title ?? source.url) + '\n    ' + source.url + '\n');
  }

  process.stdout.write('\n--- buying signals ---\n');
  if (!signals.length) {
    process.stdout.write('  none detected (the system does not invent weak signals)\n');
  }
  for (const signal of signals) {
    process.stdout.write('  ' + signal.signalType + ' - ' + signal.title + '\n');
    process.stdout.write('    evidence: ' + String(signal.evidence ?? '').slice(0, 220) + '\n');
    process.stdout.write('    source:   ' + (signal.sourceUrl ?? '-') + '\n');
    process.stdout.write('    scores:   relevance ' + signal.relevanceScore + ', recency ' + signal.recencyScore + ', evidence ' + signal.evidenceQuality + ', confidence ' + signal.confidence + '\n');
    process.stdout.write('    reading:  ' + String(signal.interpretation ?? '') + '\n');
  }

  if (report?.companySummary) {
    process.stdout.write('\n--- analysis ---\n  ' + report.companySummary + '\n');
  }

  // The detected signals feed back into the ICP score, so the lead is scored again.
  if (icpRow && scoreBefore !== null) {
    const { qualifyContact } = await import('../src/modules/qualification/qualification.js');
    const after = await qualifyContact(contact.id, icpRow.id);
    const signalComponent = after.components.find((component) => component.key === 'buyingSignal');
    line('ICP score after', after.score + '/100 (' + after.category + ')');
    line('buying signal component', signalComponent ? signalComponent.earned + '/' + signalComponent.weight + ' - ' + signalComponent.reason : 'n/a');
  }

  if (!signals.length) {
    process.stdout.write('\nNo buying signal, so no draft is generated. That is intended behaviour.\n');
    return;
  }

  process.stdout.write('\n=== Part 2 outreach ===\n');
  const draft = await generateDraft({ contactId: contact.id });
  line('generator', draft.generator + (draft.aiStatus !== 'completed' ? ' (' + draft.aiStatus + ')' : ''));
  line('quality score', draft.quality.score + '/100');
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
  process.stdout.write('\nPart 2 demo finished.\n');
}

main().catch((err: unknown) => {
  log.error('demo failed', { err: String(err) });
  process.exit(1);
});
