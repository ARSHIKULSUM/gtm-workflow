import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { normalizeCompanyName, normalizePersonName } from '../../utils/text.js';
import { normalizeDomain } from '../../utils/domain.js';

const log = logger.child('dedupe');

export interface DedupeDecision {
  action: 'created' | 'merged' | 'matched' | 'skipped';
  entityType: 'company' | 'contact';
  id: string;
  keptId?: string;
  mergedId?: string;
  strategy?: string;
  reason: string;
}

function logMerge(entityType: string, keptId: string, mergedId: string, strategy: string, detail: Record<string, unknown>): void {
  db.insert(schema.mergeLog)
    .values({
      id: newId('mrg'),
      entityType,
      keptId,
      mergedId,
      strategy,
      detail,
    })
    .run();
  db.insert(schema.auditLogs)
    .values({
      id: newId('aud'),
      action: 'merge',
      entityType,
      entityId: keptId,
      actor: 'system',
      before: { mergedId },
      after: { keptId },
      note: 'merged via ' + strategy,
    })
    .run();
}

export function findCompanyByDomain(domain: string): typeof schema.companies.$inferSelect | undefined {
  if (!domain) return undefined;
  return db
    .select()
    .from(schema.companies)
    .where(and(eq(schema.companies.normalizedDomain, domain), or(isNull(schema.companies.mergedIntoId), ne(schema.companies.mergedIntoId, ''))))
    .get();
}

export function normalizeLinkedinUrl(url: string): string {
  return url.trim().toLowerCase().replace(/\?.*$/, '').replace(/\/+$/, '');
}

export function findCompanyByLinkedinUrl(url: string): typeof schema.companies.$inferSelect | undefined {
  const normalized = normalizeLinkedinUrl(url);
  if (!normalized) return undefined;
  const rows = db
    .select()
    .from(schema.companies)
    .where(or(isNull(schema.companies.mergedIntoId), ne(schema.companies.mergedIntoId, '')))
    .all();
  return rows.find((row) => row.linkedinUrl && normalizeLinkedinUrl(row.linkedinUrl) === normalized);
}

export function findCompanyByName(name: string, country: string | null): typeof schema.companies.$inferSelect | undefined {
  const normalized = normalizeCompanyName(name);
  if (!normalized) return undefined;
  const rows = db
    .select()
    .from(schema.companies)
    .where(and(eq(schema.companies.normalizedName, normalized), or(isNull(schema.companies.mergedIntoId), ne(schema.companies.mergedIntoId, ''))))
    .all();
  if (country) {
    const scoped = rows.find((row) => (row.country ?? '').toLowerCase() === country.toLowerCase());
    if (scoped) return scoped;
  }
  return rows[0];
}

/** Merge a duplicate company into the kept record, preserving all evidence. */
export function mergeCompanies(keptId: string, mergedId: string, strategy: string): void {
  const kept = db.select().from(schema.companies).where(eq(schema.companies.id, keptId)).get();
  const merged = db.select().from(schema.companies).where(eq(schema.companies.id, mergedId)).get();
  if (!kept || !merged) return;

  const patch: Record<string, unknown> = {};
  const fillable = ['website', 'domain', 'normalizedDomain', 'industry', 'subIndustry', 'description', 'products',
    'targetCustomers', 'headquarters', 'country', 'state', 'city', 'employeeCount', 'revenueEstimate', 'fundingStage',
    'linkedinUrl', 'careersUrl', 'companyStatus', 'sizeBucket', 'discoverySource', 'discoverySourceUrl'] as const;
  for (const key of fillable) {
    const keptValue = kept[key as keyof typeof kept];
    const mergedValue = merged[key as keyof typeof merged];
    if ((keptValue === null || keptValue === undefined || keptValue === '') && mergedValue !== null && mergedValue !== undefined && mergedValue !== '') {
      patch[key] = mergedValue;
    }
  }
  const mergedTech = (merged.technologies ?? []) as string[];
  const keptTech = (kept.technologies ?? []) as string[];
  if (mergedTech.length > keptTech.length) patch.technologies = [...new Set([...keptTech, ...mergedTech])];

  if (Object.keys(patch).length > 0) {
    db.update(schema.companies).set(patch as never).where(eq(schema.companies.id, keptId)).run();
  }

  // Move contacts to the kept company.
  db.update(schema.contacts).set({ companyId: keptId }).where(eq(schema.contacts.companyId, mergedId)).run();
  // Move field evidence so no source history is lost.
  db.update(schema.enrichmentRecords)
    .set({ entityId: keptId })
    .where(and(eq(schema.enrichmentRecords.entityType, 'company'), eq(schema.enrichmentRecords.entityId, mergedId)))
    .run();
  db.update(schema.companyTechnologies)
    .set({ companyId: keptId })
    .where(eq(schema.companyTechnologies.companyId, mergedId))
    .run();

  db.update(schema.companies)
    .set({ mergedIntoId: keptId, enrichmentStatus: 'merged', lastUpdatedAt: new Date().toISOString() })
    .where(eq(schema.companies.id, mergedId))
    .run();

  logMerge('company', keptId, mergedId, strategy, { keptName: kept.name, mergedName: merged.name });
  log.info('company merged', { keptId, mergedId, strategy });
}

export interface CompanyCandidate {
  name: string;
  domain: string | null;
  website: string | null;
  country: string | null;
  linkedinUrl?: string | null;
}

export function upsertCompany(candidate: CompanyCandidate, strategy: string): DedupeDecision {
  const domain = normalizeDomain(candidate.domain || candidate.website || '');
  const normalizedName = normalizeCompanyName(candidate.name);

  if (domain) {
    const existing = findCompanyByDomain(domain);
    if (existing) {
      // Already known: keep the record and add the new source as evidence instead of merging.
      return { action: 'matched', entityType: 'company', id: existing.id, keptId: existing.id, strategy: 'domain', reason: 'company already exists for domain ' + domain };
    }
  }
  if (candidate.linkedinUrl) {
    const byLinkedin = findCompanyByLinkedinUrl(candidate.linkedinUrl);
    if (byLinkedin) {
      return { action: 'matched', entityType: 'company', id: byLinkedin.id, keptId: byLinkedin.id, strategy: 'linkedin_url', reason: 'company already exists for LinkedIn URL ' + candidate.linkedinUrl };
    }
  }
  const byName = findCompanyByName(candidate.name, candidate.country);
  if (byName) {
    return { action: 'matched', entityType: 'company', id: byName.id, keptId: byName.id, strategy: 'name_country', reason: 'company already exists with the same normalized name' };
  }

  const id = newId('cmp');
  const now = new Date().toISOString();
  db.insert(schema.companies)
    .values({
      id,
      name: candidate.name,
      website: candidate.website,
      domain: domain || null,
      normalizedDomain: domain || null,
      normalizedName,
      country: candidate.country,
      technologies: [],
      discoverySource: strategy,
      firstDiscoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'discovered',
    })
    .run();
  return { action: 'created', entityType: 'company', id, strategy, reason: 'new company created' };
}

export function findContactByEmail(email: string): typeof schema.contacts.$inferSelect | undefined {
  if (!email) return undefined;
  return db
    .select()
    .from(schema.contacts)
    .where(and(eq(schema.contacts.email, email.toLowerCase()), or(isNull(schema.contacts.mergedIntoId), ne(schema.contacts.mergedIntoId, ''))))
    .get();
}

export function findContactByProfile(profileUrl: string): typeof schema.contacts.$inferSelect | undefined {
  if (!profileUrl) return undefined;
  return db
    .select()
    .from(schema.contacts)
    .where(and(eq(schema.contacts.profileUrl, profileUrl), or(isNull(schema.contacts.mergedIntoId), ne(schema.contacts.mergedIntoId, ''))))
    .get();
}

export function findContactByNameAndCompany(fullName: string, companyId: string): typeof schema.contacts.$inferSelect | undefined {
  const normalized = normalizePersonName(fullName);
  if (!normalized) return undefined;
  const rows = db
    .select()
    .from(schema.contacts)
    .where(and(eq(schema.contacts.normalizedFullName, normalized), eq(schema.contacts.companyId, companyId)))
    .all();
  return rows[0];
}

/** Merge a duplicate contact into the kept record. */
export function mergeContacts(keptId: string, mergedId: string, strategy: string): void {
  const kept = db.select().from(schema.contacts).where(eq(schema.contacts.id, keptId)).get();
  const merged = db.select().from(schema.contacts).where(eq(schema.contacts.id, mergedId)).get();
  if (!kept || !merged) return;
  const patch: Record<string, unknown> = {};
  const fillable = ['firstName', 'lastName', 'jobTitle', 'department', 'seniority', 'currentCompany', 'email',
    'emailVerificationStatus', 'emailConfidence', 'phone', 'phoneSource', 'profileUrl', 'location',
    'employmentStatus', 'discoverySource', 'discoverySourceUrl'] as const;
  for (const key of fillable) {
    const keptValue = kept[key as keyof typeof kept];
    const mergedValue = merged[key as keyof typeof merged];
    if ((keptValue === null || keptValue === undefined || keptValue === '') && mergedValue !== null && mergedValue !== undefined && mergedValue !== '') {
      patch[key] = mergedValue;
    }
  }
  if (Object.keys(patch).length > 0) {
    db.update(schema.contacts).set(patch as never).where(eq(schema.contacts.id, keptId)).run();
  }
  db.update(schema.enrichmentRecords)
    .set({ entityId: keptId })
    .where(and(eq(schema.enrichmentRecords.entityType, 'contact'), eq(schema.enrichmentRecords.entityId, mergedId)))
    .run();
  db.update(schema.emailRecords)
    .set({ contactId: keptId })
    .where(eq(schema.emailRecords.contactId, mergedId))
    .run();
  db.update(schema.phoneRecords)
    .set({ contactId: keptId })
    .where(eq(schema.phoneRecords.contactId, mergedId))
    .run();
  db.update(schema.contacts)
    .set({ mergedIntoId: keptId, lastUpdatedAt: new Date().toISOString() })
    .where(eq(schema.contacts.id, mergedId))
    .run();
  logMerge('contact', keptId, mergedId, strategy, { keptName: kept.fullName, mergedName: merged.fullName });
}

export interface ContactCandidate {
  fullName: string;
  email?: string | null;
  profileUrl?: string | null;
  companyId: string | null;
  jobTitle?: string | null;
  location?: string | null;
}

/**
 * Deduplicate a contact. Two people with the same name are never merged on the
 * name alone: an email, a profile URL, or a matching title/location is required.
 */
export function upsertContact(candidate: ContactCandidate, strategy: string): DedupeDecision {
  const email = candidate.email ? candidate.email.toLowerCase().trim() : null;
  const normalizedName = normalizePersonName(candidate.fullName);

  if (email) {
    const existing = findContactByEmail(email);
    if (existing) {
      // Already known: keep the record, the new source is stored as evidence.
      return { action: 'matched', entityType: 'contact', id: existing.id, keptId: existing.id, strategy: 'email', reason: 'contact already exists with the same email' };
    }
  }
  if (candidate.profileUrl) {
    const existing = findContactByProfile(candidate.profileUrl);
    if (existing) {
      return { action: 'matched', entityType: 'contact', id: existing.id, keptId: existing.id, strategy: 'profile_url', reason: 'contact already exists with the same profile URL' };
    }
  }
  if (candidate.companyId) {
    const sameName = findContactByNameAndCompany(candidate.fullName, candidate.companyId);
    if (sameName) {
      const titleMatches = Boolean(
        candidate.jobTitle && sameName.jobTitle &&
        candidate.jobTitle.toLowerCase() === sameName.jobTitle.toLowerCase(),
      );
      const locationMatches = Boolean(
        candidate.location && sameName.location &&
        candidate.location.toLowerCase() === sameName.location.toLowerCase(),
      );
      if (titleMatches || locationMatches) {
        return { action: 'matched', entityType: 'contact', id: sameName.id, keptId: sameName.id, strategy: 'name_company_title_or_location', reason: 'same person at the same company with a matching title or location' };
      }
      return { action: 'skipped', entityType: 'contact', id: sameName.id, strategy: 'ambiguous_name', reason: 'identical name at the same company without a second matching signal - not merged' };
    }
  }

  const id = newId('con');
  const now = new Date().toISOString();
  const parts = candidate.fullName.trim().split(/\s+/);
  db.insert(schema.contacts)
    .values({
      id,
      companyId: candidate.companyId,
      firstName: parts[0] ?? null,
      lastName: parts.length > 1 ? parts.slice(1).join(' ') : null,
      fullName: candidate.fullName.trim(),
      normalizedFullName: normalizedName,
      jobTitle: candidate.jobTitle ?? null,
      location: candidate.location ?? null,
      email,
      profileUrl: candidate.profileUrl ?? null,
      discoverySource: strategy,
      discoveredAt: now,
      lastUpdatedAt: now,
      enrichmentStatus: 'discovered',
    })
    .run();
  return { action: 'created', entityType: 'contact', id, strategy, reason: 'new contact created' };
}
