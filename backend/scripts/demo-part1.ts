import { runMigrations } from '../src/database/migrate.js';
import { createIcp, listIcps } from '../src/modules/icp/icp.service.js';
import { discoverCompanies } from '../src/modules/discovery/company-discovery.js';
import { discoverPeople } from '../src/modules/discovery/people-discovery.js';
import { enrichCompany, enrichContact } from '../src/modules/enrichment/enrichment.js';
import { qualifyContact } from '../src/modules/qualification/qualification.js';
import { getOverview } from '../src/modules/dashboard/dashboard.js';
import { exportCompanies, exportContacts } from '../src/modules/export/export.js';
import { db, schema } from '../src/database/client.js';
import { eq } from 'drizzle-orm';

const argValue = (flag: string, fallback: number): number => {
  const index = process.argv.indexOf(flag);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) ? value : fallback;
};

const count = argValue('--count', 5);

function heading(text: string): void {
  process.stdout.write('\n=== ' + text + ' ===\n');
}

async function main(): Promise<void> {
  runMigrations();

  heading('1. ICP profile');
  let icp = listIcps()[0];
  if (!icp) {
    icp = createIcp({
      name: 'Demo - B2B SaaS United States (20-200 employees)',
      industry: 'software',
      subIndustry: 'saas',
      country: 'United States',
      employeeMin: 20,
      employeeMax: 200,
      technologies: ['HubSpot', 'Salesforce', 'React'],
      keywords: ['saas', 'software'],
      excludedIndustries: ['consulting', 'marketing agency'],
      targetJobTitles: ['Founder', 'Co-Founder', 'CEO', 'VP of Sales', 'Head of Growth', 'CRO'],
      seniorityLevels: ['c_suite', 'founder', 'vp'],
    });
  }
  process.stdout.write('Using ICP: ' + icp.name + ' (' + icp.id + ')\n');

  heading('2. Company discovery');
  const discovery = await discoverCompanies({ icpId: icp.id, count });
  process.stdout.write(
    'providers: ' + (discovery.providers.join(', ') || 'none') +
    ' | raw results: ' + discovery.rawResults +
    ' | created: ' + discovery.created +
    ' | matched: ' + discovery.matched +
    ' | skipped: ' + discovery.skipped + '\n',
  );
  if (discovery.errors.length) process.stdout.write('provider errors: ' + discovery.errors.join(' | ') + '\n');

  const companies = db.select().from(schema.companies).all();
  process.stdout.write('\nCompanies in the database:\n');
  for (const company of companies.slice(0, 20)) {
    process.stdout.write(
      ' - ' + company.name +
      ' [' + (company.domain || 'no domain') + ']' +
      ' industry=' + (company.industry || 'unknown') +
      ' employees=' + (company.employeeCount ?? 'unknown') +
      ' country=' + (company.country || 'unknown') +
      ' status=' + company.enrichmentStatus + '\n',
    );
  }

  heading('3. Enrichment, people discovery and qualification');
  const targets = companies.slice(0, Math.min(3, companies.length));
  for (const company of targets) {
    const enrichment = await enrichCompany(company.id);
    process.stdout.write(
      '\n' + company.name + ': enriched ' + enrichment.fieldsEnriched.join(', ') +
      ' | still missing: ' + (enrichment.fieldsStillMissing.join(', ') || 'none') +
      ' | technologies: ' + enrichment.technologiesDetected +
      ' | conflicts: ' + (enrichment.conflicts.join(', ') || 'none') + '\n',
    );

    const people = await discoverPeople({ companyId: company.id, icpId: icp.id });
    process.stdout.write(
      '  people: ' + people.candidates + ' candidates, ' + people.created + ' new, ' +
      people.titleMatches + ' matched an ICP target role\n',
    );

    const contacts = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, company.id)).all();
    for (const contact of contacts.slice(0, 5)) {
      const contactReport = await enrichContact(contact.id);
      const refreshed = db.select().from(schema.contacts).where(eq(schema.contacts.id, contact.id)).get();
      process.stdout.write(
        '  ' + contact.fullName + ' (' + (contact.jobTitle || 'no title') + ')' +
        ' email=' + (refreshed?.email || 'none') +
        ' status=' + (refreshed?.emailVerificationStatus || 'unknown') +
        ' (' + (refreshed?.emailConfidence ?? 0) + '% confidence)\n',
      );
      const qualification = await qualifyContact(contact.id, icp.id);
      process.stdout.write(
        '    ICP score ' + qualification.score + '/100 -> ' + qualification.category +
        ' (ai: ' + qualification.aiStatus + ')\n',
      );
    }
  }

  heading('4. Dashboard overview');
  const overview = getOverview();
  for (const [key, value] of Object.entries(overview)) {
    if (typeof value === 'number') process.stdout.write('  ' + key + ': ' + value + '\n');
  }

  heading('5. CSV export sample');
  const csv = exportContacts();
  process.stdout.write(csv.split('\n').slice(0, 4).join('\n') + '\n');
  process.stdout.write('companies csv rows: ' + exportCompanies().split('\n').length + '\n');

  heading('Done');
  process.stdout.write('All Part 1 data is persisted in the SQLite database.\n');
}

main().catch((err: unknown) => {
  process.stderr.write('demo failed: ' + String(err) + '\n');
  process.exit(1);
});
