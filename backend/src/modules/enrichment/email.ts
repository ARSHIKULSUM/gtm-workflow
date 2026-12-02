import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { inferEmailPatterns, isValidEmailSyntax } from '../../utils/email.js';
import { normalizeDomain } from '../../utils/domain.js';
import { verifyEmail } from '../../integrations/email-verification/verifier.js';
import { domainEmailSearch, isHunterAvailable } from '../../integrations/hunter/hunter.js';
import type { FetchedPage } from '../../integrations/website/fetcher.js';

const log = logger.child('email');

export interface DiscoveredEmail {
  email: string;
  method: 'public_page' | 'provider' | 'pattern';
  source: string;
  sourceUrl: string | null;
  predicted: boolean;
}

/** Find a mailbox published on the company website for this specific person. */
export function emailFromWebsite(contact: typeof schema.contacts.$inferSelect, pages: FetchedPage[]): DiscoveredEmail | null {
  const first = (contact.firstName ?? '').toLowerCase();
  const last = (contact.lastName ?? '').toLowerCase();
  const full = (contact.fullName ?? '').toLowerCase();
  if (!first && !full) return null;
  for (const page of pages) {
    for (const email of page.emails) {
      if (!isValidEmailSyntax(email)) continue;
      const local = email.split('@')[0]?.toLowerCase() ?? '';
      const hasFirst = first && local.includes(first);
      const hasLast = last && local.includes(last);
      const hasFull = full && local.replace(/[^a-z]/g, '').includes(full.replace(/[^a-z]/g, ''));
      if ((hasFirst && hasLast) || hasFull) {
        return { email, method: 'public_page', source: 'company_website', sourceUrl: page.url, predicted: false };
      }
    }
  }
  return null;
}

/** Infer likely mailbox formats from the person's name and the company domain. */
export function predictEmail(contact: typeof schema.contacts.$inferSelect, domain: string): DiscoveredEmail | null {
  const first = contact.firstName ?? '';
  const last = contact.lastName ?? '';
  if (!first || !last || !domain) return null;
  const candidates = inferEmailPatterns(first, last, domain);
  if (!candidates.length) return null;
  return { email: candidates[0], method: 'pattern', source: 'pattern_inference', sourceUrl: null, predicted: true };
}

/** Ask Hunter.io for published mailboxes on the company domain (optional provider). */
export async function emailFromHunter(contact: typeof schema.contacts.$inferSelect, domain: string): Promise<DiscoveredEmail | null> {
  if (!isHunterAvailable() || !domain) return null;
  const emails = await domainEmailSearch(domain);
  if (!emails.length) return null;
  const first = (contact.firstName ?? '').toLowerCase();
  const last = (contact.lastName ?? '').toLowerCase();
  const exact = emails.find((e) => {
    const local = e.email.split('@')[0]?.toLowerCase() ?? '';
    if (first && last) return local.includes(first) && local.includes(last);
    return Boolean(first && local.includes(first));
  });
  const chosen = exact ?? emails[0];
  return { email: chosen.email, method: 'provider', source: 'hunter.io', sourceUrl: null, predicted: false };
}

export interface StoredEmail {
  id: string;
  email: string;
  status: string;
  confidence: number;
}

/** Persist an email record with its verification checks. */
export async function storeEmail(params: {
  contactId: string;
  companyId: string | null;
  discovered: DiscoveredEmail;
  makePrimary?: boolean;
}): Promise<StoredEmail> {
  const verification = await verifyEmail(params.discovered.email);
  const status = params.discovered.predicted ? 'predicted' : verification.status;
  const confidence = params.discovered.predicted ? Math.min(verification.confidence, 30) : verification.confidence;

  const existing = db
    .select()
    .from(schema.emailRecords)
    .where(eq(schema.emailRecords.email, params.discovered.email))
    .all();

  const id = newId('eml');
  const now = new Date().toISOString();
  db.insert(schema.emailRecords)
    .values({
      id,
      contactId: params.contactId,
      companyId: params.companyId,
      email: params.discovered.email,
      status,
      discoveryMethod: params.discovered.method,
      discoverySource: params.discovered.source,
      discoverySourceUrl: params.discovered.sourceUrl,
      syntaxStatus: verification.syntaxStatus,
      domainStatus: verification.domainStatus,
      mxStatus: verification.mxStatus,
      mailboxVerificationStatus: verification.mailboxVerificationStatus,
      disposableStatus: verification.disposableStatus,
      roleBasedStatus: verification.roleBasedStatus,
      verificationProvider: verification.verificationProvider,
      verificationDate: now,
      confidence,
      isPrimary: params.makePrimary === true,
      isCurrent: true,
    })
    .run();

  log.info('email stored', { email: params.discovered.email, status, confidence });
  return { id, email: params.discovered.email, status, confidence };
}
