import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';

export interface DashboardOverview {
  companiesDiscovered: number;
  contactsDiscovered: number;
  enrichedContacts: number;
  verifiedFields: number;
  unverifiedFields: number;
  qualifiedLeads: number;
  rejectedLeads: number;
  pendingReviews: number;
  emailsFound: number;
  emailsPredicted: number;
  conflicts: number;
  providerUsage: { provider: string; calls: number; failures: number }[];
}

function countBy<T extends { status: string }>(rows: T[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.status, (map.get(row.status) ?? 0) + 1);
  return map;
}

export function getOverview(): DashboardOverview {
  const verificationRows = db.select().from(schema.enrichmentRecords).all();
  const byStatus = countBy(verificationRows.map((row) => ({ status: row.verificationStatus })));
  const verified = (byStatus.get('verified') || 0) + (byStatus.get('partially_verified') || 0);
  const unverified = (byStatus.get('unverified') || 0) + (byStatus.get('missing') || 0) + (byStatus.get('stale') || 0);

  const qualificationRows = db
    .select()
    .from(schema.qualificationScores)
    .where(eq(schema.qualificationScores.isCurrent, true))
    .all();
  const byCategory = countBy(qualificationRows.map((row) => ({ status: row.category })));

  const emailRows = db.select().from(schema.emailRecords).all();
  const byEmailStatus = countBy(emailRows.map((row) => ({ status: row.status })));

  const usageRows = db.select().from(schema.providerUsage).all();
  const usageMap = new Map<string, { calls: number; failures: number }>();
  for (const row of usageRows) {
    const current = usageMap.get(row.provider) || { calls: 0, failures: 0 };
    current.calls += 1;
    // A 404 on an optional page is not a provider failure.
    if (!row.success && row.statusCode !== 404) current.failures += 1;
    usageMap.set(row.provider, current);
  }

  const companies = db.select().from(schema.companies).all();
  const contacts = db.select().from(schema.contacts).all();

  return {
    companiesDiscovered: companies.length,
    contactsDiscovered: contacts.length,
    enrichedContacts: contacts.filter((row) => row.enrichmentStatus === 'enriched' || row.enrichmentStatus === 'partially_enriched').length,
    verifiedFields: verified,
    unverifiedFields: unverified,
    qualifiedLeads: byCategory.get('qualified') || 0,
    rejectedLeads: byCategory.get('not_qualified') || 0,
    pendingReviews: (byCategory.get('pending') || 0) + (byCategory.get('needs_review') || 0),
    emailsFound: (byEmailStatus.get('provider_verified') || 0) + (byEmailStatus.get('found_publicly') || 0),
    emailsPredicted: byEmailStatus.get('predicted') || 0,
    conflicts: byStatus.get('conflicting') || 0,
    providerUsage: [...usageMap.entries()].map(([provider, value]) => ({
      provider,
      calls: value.calls,
      failures: value.failures,
    })),
  };
}
