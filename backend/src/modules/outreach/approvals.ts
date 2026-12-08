import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { countWords, scoreEmailQuality } from './quality.js';
import { isSuppressed } from '../suppression/suppression.js';
import { listSignalsForContact, latestReportForContact } from '../research/agent.js';

const log = logger.child('outreach-approvals');

export interface DraftFilters {
  status?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  icpProfileId?: string | null;
  limit?: number;
  /**
   * A draft that was replaced by a newer one is kept out of the list.
   * Regenerating a message must not double the rows a reviewer sees.
   */
  includeSuperseded?: boolean;
}

export function listDrafts(filters: DraftFilters = {}) {
  const conditions = [];
  if (!filters.includeSuperseded) conditions.push(eq(schema.emailDrafts.isCurrent, true));
  if (filters.status) conditions.push(eq(schema.emailDrafts.status, filters.status));
  if (filters.contactId) conditions.push(eq(schema.emailDrafts.contactId, filters.contactId));
  if (filters.companyId) conditions.push(eq(schema.emailDrafts.companyId, filters.companyId));
  if (filters.icpProfileId) conditions.push(eq(schema.emailDrafts.icpProfileId, filters.icpProfileId));
  const query = db.select().from(schema.emailDrafts).$dynamic();
  if (conditions.length) query.where(and(...conditions));
  return query.orderBy(desc(schema.emailDrafts.createdAt)).limit(filters.limit ?? 100).all();
}

export function getDraft(id: string) {
  return db.select().from(schema.emailDrafts).where(eq(schema.emailDrafts.id, id)).get();
}

export function getContact(id: string) {
  return db.select().from(schema.contacts).where(eq(schema.contacts.id, id)).get();
}

export function getCompany(id: string) {
  return db.select().from(schema.companies).where(eq(schema.companies.id, id)).get();
}

/** Recalculate the quality score after a human edit. */
export function rescoreDraft(draftId: string): { score: number; checks: string[]; reviewRequired: boolean } | null {
  const draft = getDraft(draftId);
  if (!draft) return null;
  const contact = draft.contactId ? getContact(draft.contactId) : undefined;
  const company = draft.companyId ? getCompany(draft.companyId) : undefined;
  const report = draft.contactId ? latestReportForContact(draft.contactId) : undefined;
  const storedUrls = report
    ? db.select().from(schema.researchSources).where(eq(schema.researchSources.reportId, report.id)).all().map((row) => row.url)
    : [];
  const signal = draft.signalId
    ? db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.id, draft.signalId)).get()
    : undefined;

  const researchAgeDays = report?.createdAt
    ? Math.floor((Date.now() - new Date(report.createdAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;

  const quality = scoreEmailQuality({
    subject: draft.subject ?? '',
    body: draft.body ?? '',
    contactEmail: contact?.email ?? null,
    contactName: contact?.fullName ?? null,
    companyName: company?.name ?? '',
    productName: null,
    productTerms: [],
    evidenceText: [signal?.evidence ?? '', signal?.description ?? '', report?.companySummary ?? ''].join(' '),
    evidenceUrls: (draft.sourceUrls ?? []) as string[],
    validatedUrls: storedUrls,
    researchAgeDays,
    knownSignalTitles: draft.contactId ? listSignalsForContact(draft.contactId).map((item) => item.title) : [],
  });

  db.update(schema.emailDrafts)
    .set({
      qualityScore: quality.score,
      qualityChecks: quality.checks.map((check) => check.label + ': ' + (check.passed ? 'pass' : 'FAIL - ' + check.detail)),
      reviewRequired: quality.reviewRequired,
      wordCount: countWords(draft.body ?? ''),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.emailDrafts.id, draftId))
    .run();

  return {
    score: quality.score,
    checks: quality.checks.map((check) => check.label + ': ' + (check.passed ? 'pass' : 'FAIL - ' + check.detail)),
    reviewRequired: quality.reviewRequired,
  };
}

/** A human may edit the subject and the body. */
export function updateDraft(draftId: string, patch: { subject?: string; body?: string }): boolean {
  const draft = getDraft(draftId);
  if (!draft) return false;
  const update: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (patch.subject !== undefined) update.subject = patch.subject;
  if (patch.body !== undefined) update.body = patch.body;
  db.update(schema.emailDrafts).set(update as never).where(eq(schema.emailDrafts.id, draftId)).run();
  rescoreDraft(draftId);
  return true;
}

/**
 * Human approval. Opt-out and missing address are hard blocks - a suppressed
 * contact can never be approved, not even by hand.
 */
export function approveDraft(draftId: string): { ok: boolean; reason?: string } {
  const draft = getDraft(draftId);
  if (!draft) return { ok: false, reason: 'draft not found' };
  const contact = draft.contactId ? getContact(draft.contactId) : undefined;
  if (!contact?.email) return { ok: false, reason: 'the contact has no email address' };
  if (isSuppressed(contact.email)) return { ok: false, reason: 'the contact is on the suppression list' };
  db.update(schema.emailDrafts)
    .set({ status: 'approved', updatedAt: new Date().toISOString() })
    .where(eq(schema.emailDrafts.id, draftId))
    .run();
  db.insert(schema.auditLogs)
    .values({
      id: newId('aud'),
      action: 'approve_draft',
      entityType: 'email_draft',
      entityId: draftId,
      actor: 'human',
      after: { status: 'approved', qualityScore: draft.qualityScore },
      note: 'approved by a human reviewer',
      createdAt: new Date().toISOString(),
    })
    .run();
  log.info('draft approved', { draftId });
  return { ok: true };
}

export function rejectDraft(draftId: string, reason?: string): boolean {
  const draft = getDraft(draftId);
  if (!draft) return false;
  db.update(schema.emailDrafts)
    .set({ status: 'rejected', updatedAt: new Date().toISOString() })
    .where(eq(schema.emailDrafts.id, draftId))
    .run();
  db.insert(schema.auditLogs)
    .values({
      id: newId('aud'),
      action: 'reject_draft',
      entityType: 'email_draft',
      entityId: draftId,
      actor: 'human',
      after: { status: 'rejected' },
      note: reason ?? 'rejected by a human reviewer',
      createdAt: new Date().toISOString(),
    })
    .run();
  return true;
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

/** Approved drafts for export. Sending stays a separate, manual step. */
export function exportApprovedDrafts(): { filename: string; body: string; count: number } {
  // A draft a human approved stays in the export, even when a newer draft
  // for the same contact replaced it: the human decided on that one.
  const drafts = listDrafts({ status: 'approved', limit: 1000, includeSuperseded: true });
  const header = ['draft_id', 'contact_name', 'contact_email', 'company', 'subject', 'body', 'personalization_angle', 'quality_score', 'source_urls', 'created_at'];
  const lines = [header.join(',')];
  for (const draft of drafts) {
    const contact = draft.contactId ? getContact(draft.contactId) : undefined;
    const company = draft.companyId ? getCompany(draft.companyId) : undefined;
    lines.push(
      [
        csvCell(draft.id),
        csvCell(contact?.fullName ?? null),
        csvCell(contact?.email ?? null),
        csvCell(company?.name ?? null),
        csvCell(draft.subject),
        csvCell(draft.body),
        csvCell(draft.personalizationAngle),
        csvCell(draft.qualityScore),
        csvCell(((draft.sourceUrls ?? []) as string[]).join(' | ')),
        csvCell(draft.createdAt),
      ].join(','),
    );
  }
  return { filename: 'approved-outreach.csv', body: lines.join('\n'), count: drafts.length };
}
