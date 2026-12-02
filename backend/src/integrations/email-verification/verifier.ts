import { promises as dns } from 'node:dns';
import { logger } from '../../utils/logger.js';
import { isDisposableDomain, isRoleEmail, isValidEmailSyntax } from '../../utils/email.js';
import { normalizeDomain } from '../../utils/domain.js';
import { isHunterAvailable, verifyEmailWithHunter } from '../hunter/hunter.js';

const log = logger.child('email-verify');

export type CheckStatus = 'valid' | 'invalid' | 'unknown' | 'none' | 'not_checked';

export interface EmailVerificationResult {
  email: string;
  status: string;
  syntaxStatus: CheckStatus;
  domainStatus: CheckStatus;
  mxStatus: CheckStatus;
  disposableStatus: CheckStatus;
  roleBasedStatus: CheckStatus;
  mailboxVerificationStatus: CheckStatus;
  verificationProvider: string | null;
  confidence: number;
  notes: string[];
}

export async function checkMxRecords(domain: string): Promise<{ status: CheckStatus; hosts: string[] }> {
  try {
    const records = await dns.resolveMx(domain);
    if (!records.length) return { status: 'none', hosts: [] };
    return { status: 'valid', hosts: records.map((r) => r.exchange) };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') return { status: 'none', hosts: [] };
    return { status: 'unknown', hosts: [] };
  }
}

export async function checkDomainResolves(domain: string): Promise<CheckStatus> {
  try {
    await dns.resolve(domain);
    return 'valid';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND') return 'invalid';
    return 'unknown';
  }
}

/**
 * Verify an email address without ever asserting mailbox existence from MX records.
 * A valid MX record proves the domain accepts mail, not that this mailbox exists.
 */
export async function verifyEmail(email: string): Promise<EmailVerificationResult> {
  const notes: string[] = [];
  const syntaxStatus: CheckStatus = isValidEmailSyntax(email) ? 'valid' : 'invalid';
  const domain = normalizeDomain(email.split('@')[1] ?? '');
  const disposableStatus: CheckStatus = isDisposableDomain(domain) ? 'invalid' : 'valid';
  const roleBasedStatus: CheckStatus = isRoleEmail(email) ? 'valid' : 'invalid';

  if (syntaxStatus === 'invalid') {
    return {
      email,
      status: 'invalid',
      syntaxStatus,
      domainStatus: 'not_checked',
      mxStatus: 'not_checked',
      disposableStatus,
      roleBasedStatus,
      mailboxVerificationStatus: 'not_checked',
      verificationProvider: null,
      confidence: 5,
      notes: ['syntax invalid'],
    };
  }

  const domainStatus = await checkDomainResolves(domain);
  const mx = await checkMxRecords(domain);

  let mailboxStatus: CheckStatus = 'not_checked';
  let provider: string | null = null;
  let providerScore: number | null = null;
  if (isHunterAvailable()) {
    const hunter = await verifyEmailWithHunter(email);
    if (hunter) {
      provider = 'hunter.io';
      providerScore = hunter.score;
      mailboxStatus = hunter.status === 'valid' ? 'valid' : hunter.status === 'invalid' ? 'invalid' : 'unknown';
      if (hunter.disposable) notes.push('provider flagged disposable domain');
      if (hunter.smtp_server) notes.push('provider reported a responsive SMTP server');
    }
  } else {
    notes.push('no mailbox-level verification provider configured');
  }

  let status = 'unverified';
  let confidence = 20;
  if (domainStatus === 'invalid' || mx.status === 'none') {
    status = 'invalid';
    confidence = 10;
    notes.push(mx.status === 'none' ? 'domain has no MX records' : 'domain does not resolve');
  } else if (mailboxStatus === 'valid') {
    status = 'provider_verified';
    confidence = Math.max(60, providerScore ?? 80);
  } else if (mx.status === 'valid') {
    status = 'mx_valid';
    confidence = 45;
    notes.push('MX records confirm the domain accepts mail; the mailbox itself is not verified');
  } else if (domainStatus === 'valid') {
    status = 'domain_valid';
    confidence = 35;
  }
  if (roleBasedStatus === 'valid') {
    confidence = Math.min(confidence, 35);
    notes.push('role-based address (not a personal mailbox)');
  }
  if (disposableStatus === 'invalid') {
    status = 'invalid';
    confidence = 5;
    notes.push('disposable email provider');
  }

  log.debug('email verified', { email, status, confidence });
  return {
    email,
    status,
    syntaxStatus,
    domainStatus,
    mxStatus: mx.status,
    disposableStatus,
    roleBasedStatus,
    mailboxVerificationStatus: mailboxStatus,
    verificationProvider: provider,
    confidence,
    notes,
  };
}
