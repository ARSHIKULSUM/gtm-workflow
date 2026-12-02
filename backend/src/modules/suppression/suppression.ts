import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';

/** Opt-out list: an email here is never enriched, exported as a target or contacted. */
export function isSuppressed(email: string | null | undefined): boolean {
  if (!email) return false;
  const row = db
    .select()
    .from(schema.suppressionList)
    .where(eq(schema.suppressionList.email, email.toLowerCase().trim()))
    .get();
  return Boolean(row && row.active);
}

export function suppressionReason(email: string | null | undefined): string | null {
  if (!email) return null;
  const row = db
    .select()
    .from(schema.suppressionList)
    .where(eq(schema.suppressionList.email, email.toLowerCase().trim()))
    .get();
  return row ? row.reason ?? 'suppressed' : null;
}
