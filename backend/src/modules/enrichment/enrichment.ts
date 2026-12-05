import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { classifyPhone, normalizePhone } from '../../utils/phone.js';
import { listFieldEvidence } from '../verification/field-store.js';
import { emailFromHunter, predictEmail, storeEmail } from './email.js';
import { runWaterfall } from './waterfall.js';
import { ApolloProvider, DatabaseProvider, WebsiteProvider, WikipediaProvider } from './providers.js';
import { getApolloJobPostings } from '../../integrations/apollo/apollo.js';
import { isRevenueRole } from '../../integrations/roles.js';
import { extractJobPostings } from '../../integrations/research/website.js';
import { recordHiringSignal } from '../signals/hiring.js';
import { getIcp } from '../icp/icp.service.js';
import type { EnrichmentCandidate, EnrichmentProvider } from './provider.js';

const log = logger.child('enrichment');

/**
 * The largest team a company can have that is still worth recording.
 *
 * A number above this came from a page that counted something else, such as
 * the customers of a company.
 */
const LARGEST_TEAM = 50_000;

export interface EnrichmentReport {
  entityType: 'company' | 'contact';
  entityId: string;
  sourcesUsed: string[];
  fieldsEnriched: string[];
  fieldsStillMissing: string[];
  conflicts: string[];
  technologiesDetected: number;
  emailsDiscovered: number;
  phonesDiscovered: number;
  errors: string[];
}

export const COMPANY_FIELDS = [
  'description', 'products', 'industry', 'subIndustry', 'headquarters', 'country', 'state', 'city',
  'employeeCount', 'revenueEstimate', 'fundingStage', 'website', 'careersUrl', 'technologies', 'linkedinUrl',
] as const;

export const CONTACT_FIELDS = [
  'jobTitle', 'department', 'seniority', 'email', 'phone', 'profileUrl', 'location',
] as const;

function currentEvidence(entityType: 'company' | 'contact', entityId: string): Map<string, { value: string; confidence: number; source: string; method: string }> {
  const map = new Map<string, { value: string; confidence: number; source: string; method: string }>();
  for (const row of listFieldEvidence(entityType, entityId)) {
    if (!row.isCurrent || !row.value) continue;
    const existing = map.get(row.field);
    if (!existing || row.confidence > existing.confidence) {
      map.set(row.field, { value: row.value, confidence: row.confidence, source: row.source, method: row.method });
    }
  }
  return map;
}

/**
 * The providers of a run.
 *
 * A run can ask for one provider only. The website crawl is the slow part of
 * an enrichment, and a run that only needs the fields of one provider should
 * not pay for it.
 */
function defaultProviders(website: WebsiteProvider, only?: string[] | null): EnrichmentProvider[] {
  const providers = [new DatabaseProvider(), new ApolloProvider(), website, new WikipediaProvider()];
  if (!only || !only.length) return providers;
  const wanted = new Set(only.map((name) => name.trim().toLowerCase()).filter(Boolean));
  if (!wanted.size) return providers;
  return providers.filter((provider) => wanted.has(provider.name));
}

/** The Apollo organization id of a company, when it is known. */
function readApolloOrganizationId(companyId: string): string | null {
  const row = db
    .select({ id: schema.companies.apolloOrganizationId })
    .from(schema.companies)
    .where(eq(schema.companies.id, companyId))
    .get();
  return row?.id ?? null;
}

export async function enrichCompany(
  companyId: string,
  options: { deadlineAt?: number; icpId?: string | null; only?: string[] | null } = {},
): Promise<EnrichmentReport> {
  const company = db.select().from(schema.companies).where(eq(schema.companies.id, companyId)).get();
  if (!company) throw new Error('Company not found: ' + companyId);

  const report: EnrichmentReport = {
    entityType: 'company',
    entityId: companyId,
    sourcesUsed: [],
    fieldsEnriched: [],
    fieldsStillMissing: [],
    conflicts: [],
    technologiesDetected: 0,
    emailsDiscovered: 0,
    phonesDiscovered: 0,
    errors: [],
  };

  const website = new WebsiteProvider({ deadlineAt: options.deadlineAt });
  const providers = defaultProviders(website, options.only);
  const waterfall = await runWaterfall('company', company, { providers });

  report.fieldsEnriched = waterfall.enrichedFields;
  report.conflicts = waterfall.conflicts;
  report.errors = waterfall.errors;
  report.sourcesUsed = waterfall.providersUsed;

  // Technology detection writes one row per detected technology.
  const detected = website.getDetectedTechnologies();
  if (detected.length) {
    db.delete(schema.companyTechnologies).where(eq(schema.companyTechnologies.companyId, companyId)).run();
    for (const tech of detected) {
      db.insert(schema.companyTechnologies)
        .values({
          id: newId('tec'),
          companyId,
          name: tech.name,
          category: tech.category,
          version: tech.version,
          source: tech.source,
          sourceUrl: tech.sourceUrl ?? null,
          confidence: tech.confidence,
          evidence: tech.evidence,
        })
        .run();
    }
    report.technologiesDetected = detected.length;
    const merged = Array.from(new Set([...(company.technologies ?? []), ...detected.map((tech) => tech.name)]));
    db.update(schema.companies).set({ technologies: merged }).where(eq(schema.companies.id, companyId)).run();
  }

  // Company level contact information published on the website.
  const pages = website.getPages();
  const sourcePage = pages.find((page) => /contact|about/i.test(page.url)) ?? pages[0];
  if (sourcePage) {
    for (const email of sourcePage.emails.slice(0, 5)) {
      const stored = await storeEmail({
        contactId: null as unknown as string,
        companyId,
        discovered: { email, method: 'public_page', source: 'company_website', sourceUrl: sourcePage.url, predicted: false },
      }).catch(() => undefined);
      if (stored) report.emailsDiscovered += 1;
    }
    for (const phone of sourcePage.phones.slice(0, 3)) {
      const normalized = normalizePhone(phone, company.country ?? undefined);
      if (!normalized) continue;
      db.insert(schema.phoneRecords)
        .values({
          id: newId('phn'),
          companyId,
          phone: normalized.e164,
          countryCode: normalized.countryCode || null,
          phoneType: 'company_main',
          sourceUrl: sourcePage.url,
          verificationStatus: 'unverified',
          lastCheckedAt: new Date().toISOString(),
          notes: 'published company number; not confirmed as a personal direct line',
        })
        .run();
      report.phonesDiscovered += 1;
    }
  }

  // The job postings of Apollo are a hiring signal that points at the job
  // page itself, not at a job board that may have removed it.
  if (options.icpId) {
    try {
      const icp = getIcp(options.icpId);
      const organizationId = readApolloOrganizationId(companyId);
      if (organizationId && icp) {
        const postings = await getApolloJobPostings(organizationId);
        const revenueJobs = postings
          .filter((posting) => isRevenueRole(posting.title))
          .map((posting) => ({ title: posting.title, url: posting.url, publishedAt: posting.publishedAt }));
        if (revenueJobs.length) {
          recordHiringSignal(
            companyId,
            company.name,
            revenueJobs,
            {
              departments: icp.departments,
              targetJobTitles: icp.targetJobTitles,
              technologies: icp.technologies,
            },
            'apollo',
          );
        }
      }
    } catch (error) {
      log.warn('the apollo hiring signal could not be recorded', {
        companyId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // The roles on the careers page of the company are a hiring signal that
  // points at the posting itself.
  //
  // The directory says that a company is hiring, but it does not say for
  // which role. The careers page does, and the role is what tells a seller
  // whether the company is building a revenue team or a team of engineers.
  if (options.icpId) {
    try {
      const icp = getIcp(options.icpId);
      const careersPage = pages.find((page) => page.isCareersPage);
      if (icp && careersPage) {
        const postings = extractJobPostings(careersPage.html, careersPage.url);
        const revenueJobs = postings
          .filter((posting) => isRevenueRole(posting.title))
          .map((posting) => ({ title: posting.title, url: posting.url, publishedAt: posting.postedAt }));
        // The page has been read here, so the sweep does not read it again.
        db.update(schema.companies)
          .set({
            careersRolesAt: new Date().toISOString(),
            careersRolesStatus: postings.length ? 'read' : 'no_roles',
            careersRolesCount: revenueJobs.length,
          })
          .where(eq(schema.companies.id, companyId))
          .run();
        if (revenueJobs.length) {
          recordHiringSignal(
            companyId,
            company.name,
            revenueJobs,
            {
              departments: icp.departments,
              targetJobTitles: icp.targetJobTitles,
              technologies: icp.technologies,
            },
            'company_website',
          );
        }
      }
    } catch (error) {
      log.warn('the hiring signal of the careers page could not be recorded', {
        companyId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const after = currentEvidence('company', companyId);
  const patch: Record<string, unknown> = { lastUpdatedAt: new Date().toISOString() };
  const numeric = new Set(['employeeCount', 'revenueEstimate']);
  for (const [field, evidence] of after) {
    if (field === 'technologies') continue;
    if (!(COMPANY_FIELDS as readonly string[]).includes(field) && field !== 'targetCustomers') continue;
    if (field === 'employeeCount') {
      // A team that no company of this size can have was counted from
      // something else, such as the customers of a company, so it is left
      // out rather than written as the size of the team.
      const size = Number(evidence.value);
      if (!Number.isFinite(size) || size <= 0 || size > LARGEST_TEAM) {
        log.info('an employee count that cannot be a team was not written', {
          companyId,
          value: evidence.value,
          source: evidence.source,
        });
        continue;
      }
      patch[field] = size;
      continue;
    }
    patch[field] = numeric.has(field) ? Number(evidence.value) : evidence.value;
  }

  // The technologies of the evidence, whichever provider found them, are put
  // on the company. The website detection owns its own rows, so only the
  // names that are missing are added.
  const technologyEvidence = after.get('technologies');
  const technologyNames = technologyEvidence
    ? technologyEvidence.value.split(',').map((name) => name.trim()).filter(Boolean)
    : [];
  const technologySource = technologyEvidence?.source ?? 'apollo';
  if (technologyNames.length) {
    const known = new Set(
      db
        .select()
        .from(schema.companyTechnologies)
        .where(eq(schema.companyTechnologies.companyId, companyId))
        .all()
        .map((row) => row.name.toLowerCase()),
    );
    for (const name of technologyNames) {
      if (known.has(name.toLowerCase())) continue;
      known.add(name.toLowerCase());
      db.insert(schema.companyTechnologies)
        .values({
          id: newId('tec'),
          companyId,
          name,
          category: null,
          version: null,
          source: technologySource,
          sourceUrl: null,
          confidence: 55,
          evidence: 'listed by ' + technologySource,
        })
        .run();
    }
    patch.technologies = Array.from(
      new Set([...(company.technologies ?? []), ...detected.map((tech) => tech.name), ...technologyNames]),
    );
  }
  const stillMissing = COMPANY_FIELDS.filter((field) => !after.has(field)).map(String);
  report.fieldsStillMissing = stillMissing;
  patch.enrichmentStatus = stillMissing.length === 0
    ? 'enriched'
    : report.fieldsEnriched.length > 0 ? 'partially_enriched' : 'needs_enrichment';
  db.update(schema.companies).set(patch as never).where(eq(schema.companies.id, companyId)).run();

  log.info('company enrichment finished', { companyId, enriched: report.fieldsEnriched.length, missing: stillMissing.length });
  return report;
}

export async function enrichContact(contactId: string): Promise<EnrichmentReport> {
  const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, contactId)).get();
  if (!contact) throw new Error('Contact not found: ' + contactId);
  const company = contact.companyId
    ? db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get()
    : undefined;

  const report: EnrichmentReport = {
    entityType: 'contact',
    entityId: contactId,
    sourcesUsed: [],
    fieldsEnriched: [],
    fieldsStillMissing: [],
    conflicts: [],
    technologiesDetected: 0,
    emailsDiscovered: 0,
    phonesDiscovered: 0,
    errors: [],
  };

  const website = new WebsiteProvider();
  const providers = defaultProviders(website);
  const waterfall = await runWaterfall('contact', contact, { providers });
  report.fieldsEnriched = waterfall.enrichedFields;
  report.conflicts = waterfall.conflicts;
  report.errors = waterfall.errors;
  report.sourcesUsed = waterfall.providersUsed;

  const domain = company?.domain ?? '';
  let published: EnrichmentCandidate | undefined = waterfall.publishedEmail;
  if (!published) {
    const hunter = await emailFromHunter(contact, domain);
    if (hunter) {
      published = { field: 'email', value: hunter.email, source: hunter.source, sourceUrl: hunter.sourceUrl, method: 'observed' };
      report.sourcesUsed.push(hunter.source);
    }
  }
  if (!published) {
    const predicted = predictEmail(contact, domain);
    if (predicted) {
      published = { field: 'email', value: predicted.email, source: predicted.source, sourceUrl: null, method: 'predicted' };
      report.sourcesUsed.push(predicted.source);
    }
  }

  if (published && published.value) {
    const stored = await storeEmail({
      contactId,
      companyId: company?.id ?? null,
      discovered: {
        email: String(published.value),
        method: published.method === 'predicted' ? 'pattern' : 'public_page',
        source: published.source,
        sourceUrl: published.sourceUrl ?? null,
        predicted: published.method === 'predicted',
      },
      makePrimary: true,
    });
    report.emailsDiscovered += 1;
    db.update(schema.contacts)
      .set({
        email: stored.email,
        emailVerificationStatus: stored.status,
        emailConfidence: stored.confidence,
        lastUpdatedAt: new Date().toISOString(),
      })
      .where(eq(schema.contacts.id, contactId))
      .run();
  }

  const pages = website.getPages();
  if (pages.length && !contact.phone) {
    const name = (contact.fullName ?? '').toLowerCase();
    for (const page of pages) {
      for (const phone of page.phones) {
        const normalized = normalizePhone(phone, company?.country ?? undefined);
        if (!normalized) continue;
        const nearName = name.length > 3 && page.text.toLowerCase().includes(name);
        const type = nearName ? 'person_direct' : 'company_main';
        db.insert(schema.phoneRecords)
          .values({
            id: newId('phn'),
            contactId,
            companyId: company?.id ?? null,
            phone: normalized.e164,
            countryCode: normalized.countryCode || null,
            phoneType: type,
            sourceUrl: page.url,
            verificationStatus: 'unverified',
            lastCheckedAt: new Date().toISOString(),
            contactName: nearName ? contact.fullName : null,
            notes: type === 'company_main' ? 'published company number - not confirmed as a personal direct line' : null,
          })
          .run();
        report.phonesDiscovered += 1;
        if (type === 'person_direct') {
          db.update(schema.contacts)
            .set({ phone: normalized.e164, phoneSource: page.url, lastUpdatedAt: new Date().toISOString() })
            .where(eq(schema.contacts.id, contactId))
            .run();
        }
      }
    }
  }

  const after = currentEvidence('contact', contactId);
  const stillMissing = CONTACT_FIELDS.filter((field) => !after.has(field)).map(String);
  report.fieldsStillMissing = stillMissing;
  db.update(schema.contacts)
    .set({
      enrichmentStatus: report.fieldsEnriched.length > 0
        ? 'enriched'
        : stillMissing.length === CONTACT_FIELDS.length ? 'needs_enrichment' : 'partially_enriched',
      lastUpdatedAt: new Date().toISOString(),
    })
    .where(eq(schema.contacts.id, contactId))
    .run();

  log.info('contact enrichment finished', { contactId, enriched: report.fieldsEnriched.length });
  return report;
}
