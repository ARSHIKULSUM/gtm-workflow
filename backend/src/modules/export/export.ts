import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { isSuppressed } from '../suppression/suppression.js';

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  return lines.join('\n') + '\n';
}

export function exportCompanies(): string {
  const rows = db.select().from(schema.companies).all();
  const headers = ['id', 'name', 'website', 'domain', 'industry', 'sub_industry', 'description', 'headquarters', 'country',
    'employee_count', 'revenue_estimate', 'funding_stage', 'technologies', 'linkedin_url', 'careers_url', 'company_status',
    'discovery_source', 'first_discovered_at', 'last_updated_at', 'enrichment_status', 'confidence'];
  const body = rows.map((row) => [
    row.id, row.name, row.website, row.domain, row.industry, row.subIndustry, row.description, row.headquarters, row.country,
    row.employeeCount, row.revenueEstimate, row.fundingStage, (row.technologies || []).join(' | '), row.linkedinUrl,
    row.careersUrl, row.companyStatus, row.discoverySource, row.firstDiscoveredAt, row.lastUpdatedAt, row.enrichmentStatus,
    row.confidence,
  ]);
  return toCsv(headers, body);
}

export function exportContacts(filter?: { qualificationCategory?: string; emailStatus?: string }): string {
  const rows = db
    .select()
    .from(schema.contacts)
    .leftJoin(schema.companies, eq(schema.contacts.companyId, schema.companies.id))
    .leftJoin(
      schema.qualificationScores,
      and(eq(schema.qualificationScores.contactId, schema.contacts.id), eq(schema.qualificationScores.isCurrent, true)),
    )
    .all();

  const filtered = rows.filter((row) => {
    const suppressed = isSuppressed(row.contacts.email);
    if (suppressed) return false;
    if (filter && filter.qualificationCategory && row.qualification_scores?.category !== filter.qualificationCategory) {
      return false;
    }
    if (filter && filter.emailStatus) {
      const status = row.contacts.emailVerificationStatus || '';
      if (filter.emailStatus === 'verified') {
        if (!['provider_verified', 'found_publicly', 'mx_valid'].includes(status)) return false;
      } else if (status !== filter.emailStatus) {
        return false;
      }
    }
    return true;
  });

  const headers = ['id', 'full_name', 'first_name', 'last_name', 'job_title', 'department', 'seniority', 'company',
    'company_id', 'email', 'email_verification_status', 'email_confidence', 'phone', 'profile_url', 'location',
    'employment_status', 'icp_score', 'qualification_category', 'discovery_source', 'discovered_at', 'last_updated_at',
    'enrichment_status', 'confidence'];
  const body = filtered.map((row) => [
    row.contacts.id, row.contacts.fullName, row.contacts.firstName, row.contacts.lastName, row.contacts.jobTitle,
    row.contacts.department, row.contacts.seniority, row.companies?.name || null, row.contacts.companyId, row.contacts.email,
    row.contacts.emailVerificationStatus, row.contacts.emailConfidence, row.contacts.phone, row.contacts.profileUrl,
    row.contacts.location, row.contacts.employmentStatus, row.qualification_scores?.score ?? null,
    row.qualification_scores?.category || null, row.contacts.discoverySource, row.contacts.discoveredAt,
    row.contacts.lastUpdatedAt, row.contacts.enrichmentStatus, row.contacts.confidence,
  ]);
  return toCsv(headers, body);
}
