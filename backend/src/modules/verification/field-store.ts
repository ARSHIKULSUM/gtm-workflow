import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { computeConfidence, type EvidenceMethod, type VerificationStatus } from './confidence.js';

const log = logger.child('field-store');

export interface FieldCandidate {
  field: string;
  value: string | number | null;
  source: string;
  sourceUrl?: string | null;
  method?: EvidenceMethod;
  retrievedAt?: string;
  notes?: string;
}

export interface FieldOutcome {
  field: string;
  applied: boolean;
  conflict: boolean;
  value: string | null;
  confidence: number;
  status: VerificationStatus;
  reason: string;
}

function normalize(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Store evidence for a field, detect conflicts and never overwrite a stronger
 * verified value with weaker or older information.
 */
export function recordFieldEvidence(
  entityType: 'company' | 'contact',
  entityId: string,
  candidates: FieldCandidate[],
): FieldOutcome[] {
  const outcomes: FieldOutcome[] = [];

  for (const candidate of candidates) {
    if (candidate.value === null || candidate.value === undefined || String(candidate.value).trim() === '') {
      outcomes.push({ field: candidate.field, applied: false, conflict: false, value: null, confidence: 0, status: 'missing', reason: 'no value returned' });
      continue;
    }

    const existing = db
      .select()
      .from(schema.enrichmentRecords)
      .where(
        and(
          eq(schema.enrichmentRecords.entityType, entityType),
          eq(schema.enrichmentRecords.entityId, entityId),
          eq(schema.enrichmentRecords.field, candidate.field),
        ),
      )
      .all();

    const value = String(candidate.value);
    const method = candidate.method ?? 'observed';
    const retrievedAt = candidate.retrievedAt ?? new Date().toISOString();
    const matching = existing.filter((row) => normalize(row.value ?? '') === normalize(value));
    const conflicting = existing.filter((row) => row.isCurrent && normalize(row.value ?? '') !== normalize(value));

    if (matching.length > 0) {
      // Cross-source agreement: strengthen the confidence of the existing record.
      const best = matching.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0];
      const breakdown = computeConfidence({
        source: best.source,
        method: (best.method as EvidenceMethod) ?? 'observed',
        retrievedAt: best.retrievedAt,
        agreeingSources: matching.length + 1,
      });
      db.update(schema.enrichmentRecords)
        .set({
          confidence: breakdown.score,
          verificationStatus: breakdown.status,
          lastVerifiedAt: new Date().toISOString(),
          notes: [best.notes, candidate.source + ' agrees (' + candidate.sourceUrl + ')'].filter(Boolean).join(' | '),
        })
        .where(eq(schema.enrichmentRecords.id, best.id))
        .run();
      outcomes.push({
        field: candidate.field,
        applied: true,
        conflict: false,
        value: best.value,
        confidence: breakdown.score,
        status: breakdown.status,
        reason: 'confirmed by ' + (matching.length + 1) + ' source(s)',
      });
      continue;
    }

    const breakdown = computeConfidence({ source: candidate.source, method, retrievedAt, agreeingSources: 1 });
    const conflictingRows = conflicting.filter((row) => (row.confidence ?? 0) > breakdown.score);

    if (conflictingRows.length > 0) {
      // The existing value is stronger: keep it and store the new claim as evidence only.
      const id = newId('enr');
      db.update(schema.enrichmentRecords)
        .set({
          conflictingWith: id,
          notes: [conflictingRows[0]?.notes, 'conflicts with a ' + candidate.source + ' value'].filter(Boolean).join(' | '),
        })
        .where(eq(schema.enrichmentRecords.id, conflictingRows[0]!.id))
        .run();
      db.insert(schema.enrichmentRecords)
        .values({
          id,
          entityType,
          entityId,
          field: candidate.field,
          value,
          source: candidate.source,
          sourceUrl: candidate.sourceUrl ?? null,
          method,
          retrievedAt,
          verificationStatus: 'conflicting',
          confidence: breakdown.score,
          lastVerifiedAt: retrievedAt,
          isCurrent: false,
          conflictingWith: conflictingRows[0]?.id ?? null,
          notes: 'conflicting value from a weaker/older source; existing value retained (' + candidate.source + ')',
        })
        .run();
      outcomes.push({
        field: candidate.field,
        applied: false,
        conflict: true,
        value: conflictingRows[0]?.value ?? null,
        confidence: conflictingRows[0]?.confidence ?? 0,
        status: 'conflicting',
        reason: 'existing evidence is stronger; new value stored as an alternative claim',
      });
      continue;
    }

    // New value wins: mark previous current rows as conflicting and insert this one.
    const id = newId('enr');
    for (const row of conflicting) {
      db.update(schema.enrichmentRecords)
        .set({ verificationStatus: 'conflicting', isCurrent: false, conflictingWith: id })
        .where(eq(schema.enrichmentRecords.id, row.id))
        .run();
    }
    db.insert(schema.enrichmentRecords)
      .values({
        id,
        entityType,
        entityId,
        field: candidate.field,
        value,
        source: candidate.source,
        sourceUrl: candidate.sourceUrl ?? null,
        method,
        retrievedAt,
        verificationStatus: breakdown.status,
        confidence: breakdown.score,
        lastVerifiedAt: retrievedAt,
        isCurrent: true,
        conflictingWith: conflicting[0]?.id ?? null,
        notes: candidate.notes ?? null,
      })
      .run();

    outcomes.push({
      field: candidate.field,
      applied: true,
      conflict: conflicting.length > 0,
      value,
      confidence: breakdown.score,
      status: conflicting.length > 0 ? 'conflicting' : breakdown.status,
      reason: conflicting.length > 0 ? 'value replaced a conflicting older claim; both retained' : 'new evidence applied',
    });
  }

  log.debug('field evidence recorded', { entityType, entityId, fields: outcomes.map((o) => o.field) });
  return outcomes;
}

export interface FieldEvidenceRow {
  id: string;
  field: string;
  value: string | null;
  source: string;
  sourceUrl: string | null;
  method: string;
  retrievedAt: string;
  verificationStatus: string;
  confidence: number;
  lastVerifiedAt: string | null;
  isCurrent: boolean;
  conflictingWith: string | null;
  notes: string | null;
}

export function listFieldEvidence(entityType: 'company' | 'contact', entityId: string): FieldEvidenceRow[] {
  return db
    .select()
    .from(schema.enrichmentRecords)
    .where(and(eq(schema.enrichmentRecords.entityType, entityType), eq(schema.enrichmentRecords.entityId, entityId)))
    .orderBy(desc(schema.enrichmentRecords.confidence))
    .all()
    .map((row) => ({
      id: row.id,
      field: row.field,
      value: row.value,
      source: row.source,
      sourceUrl: row.sourceUrl,
      method: row.method,
      retrievedAt: row.retrievedAt,
      verificationStatus: row.verificationStatus,
      confidence: row.confidence,
      lastVerifiedAt: row.lastVerifiedAt,
      isCurrent: Boolean(row.isCurrent),
      conflictingWith: row.conflictingWith,
      notes: row.notes,
    }));
}
