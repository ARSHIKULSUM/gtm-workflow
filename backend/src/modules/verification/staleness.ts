import { and, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';

export interface StaleEntity {
  entityType: 'company' | 'contact';
  entityId: string;
  field: string;
  lastVerifiedAt: string | null;
  ageDays: number | null;
}

export const STALE_AFTER_DAYS = 365;

/**
 * Find fields whose evidence is older than the freshness window so they can be
 * scheduled for a re-check instead of being silently trusted forever.
 */
export function findStaleEntities(olderThanDays = STALE_AFTER_DAYS): StaleEntity[] {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
  const rows = db
    .select()
    .from(schema.enrichmentRecords)
    .where(
      and(
        eq(schema.enrichmentRecords.isCurrent, true),
        or(
          eq(schema.enrichmentRecords.verificationStatus, 'stale'),
          and(
            ne(schema.enrichmentRecords.verificationStatus, 'conflicting'),
            or(isNull(schema.enrichmentRecords.lastVerifiedAt), lt(schema.enrichmentRecords.lastVerifiedAt, cutoff)),
          ),
        ),
      ),
    )
    .all();

  const out: StaleEntity[] = [];
  for (const row of rows) {
    const reference = row.lastVerifiedAt ?? row.retrievedAt;
    const ageDays = reference ? (Date.now() - new Date(reference).getTime()) / 86_400_000 : null;
    out.push({
      entityType: row.entityType as 'company' | 'contact',
      entityId: row.entityId,
      field: row.field,
      lastVerifiedAt: row.lastVerifiedAt,
      ageDays,
    });
  }
  return out;
}
