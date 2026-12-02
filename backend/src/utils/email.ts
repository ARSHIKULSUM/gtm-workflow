const EMAIL_RE = /^[^\s@,;:<>()\[\]\\"']+@[^\s@,;:<>()\[\]\\"']+\.[a-z]{2,24}$/i;

export function isValidEmailSyntax(email: string | null | undefined): boolean {
  if (!email) return false;
  const value = email.trim();
  if (value.length > 254 || value.includes('..')) return false;
  return EMAIL_RE.test(value);
}

export const ROLE_LOCAL_PARTS = [
  'info', 'sales', 'support', 'contact', 'hello', 'hi', 'admin', 'administrator', 'help',
  'team', 'office', 'inquiries', 'enquiries', 'marketing', 'press', 'media', 'careers', 'jobs',
  'billing', 'accounts', 'receipts', 'legal', 'privacy', 'security', 'abuse', 'postmaster',
  'webmaster', 'hostmaster', 'noc', 'service', 'customerservice', 'business', 'partners',
  'helloa', 'ask', 'booking', 'events', 'feedback', 'newsletter', 'subscribe', 'unsubscribe',
];

export function isRoleEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (!local) return false;
  if (ROLE_LOCAL_PARTS.includes(local)) return true;
  // generic prefixes such as sales-us / team-eu
  const stem = local.split(/[-_+.]/)[0] ?? '';
  return ROLE_LOCAL_PARTS.includes(stem);
}

/**
 * A small offline list of widely known disposable-email providers.
 * Kept local so email verification never depends on a paid API.
 */
export const DISPOSABLE_DOMAINS = new Set([
  '0-mail.com', '10minutemail.com', '20minutemail.com', '33mail.com', 'guerrillamail.com',
  'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org', 'mailinator.com',
  'mailinator.net', 'mailinator2.com', 'yopmail.com', 'yopmail.fr', 'yopmail.net',
  'temp-mail.org', 'tempmail.com', 'tempmail.net', 'temp-mail.io', 'throwawaymail.com',
  'trashmail.com', 'trashmail.net', 'sharklasers.com', 'getnada.com', 'dispostable.com',
  'maildrop.cc', 'fakeinbox.com', 'mailnesia.com', 'mintemail.com', 'mytemp.email',
  'spamgourmet.com', 'spam4.me', 'grr.la', 'emailondeck.com', 'moakt.com', 'mohmal.com',
  'discard.email', 'tempr.email', 'inboxbear.com', 'tmpmail.org', 'tmpmail.net',
  'burnermail.io', 'burner.kiwi.nz', 'anonaddy.com', 'simplelogin.io', 'duck.com',
  'mailcatch.com', 'einrot.com', 'fleckens.hu', 'mytrashmail.com', 'spambog.com',
  'mailgen.me', 'mailexpire.com', 'mailzilla.com', 'emailtemporario.com.br', 'jetable.org',
  'mytemp.email', 'notmailinator.com', 'nowmymail.com', 'pookmail.com', 'rcpt.at',
  'reallymymail.com', 'sneakemail.com', 'sofortmail.de', 'sogetthis.com', 'teleworm.com',
  'tempinbox.com', 'temporaryinbox.com', 'tempr.email', 'wegwerfmail.de', 'wegwerfmail.net',
  'zetmail.com', 'emailtemporario.com', 'emailtemporario.net', 'dropmail.me', 'klzlk.com',
  'mailsac.com', 'mailtemp.info', 'tmail.ws', 'tmails.net', 'tut.by', 'tuta.io',
  'tutamail.com', 'vomoto.com', 'vubby.com', 'emailisvalid.com', 'mail.tm', 'mail.gq',
  'mailscrap.com', 'mailnull.com', 'spam4.me', 'virtualinbox.com', 'mailbox52.org',
  'email-fake.com', 'fakemailgenerator.com', 'emailondeck.com', 'temprmail.com',
  'zzzmail.net', 'dropmail.me', 'no-spam.ws', 'nomail.pw', 'spamherelots.com',
  'supergreatmail.com', 'vomoto.com', 'emailhub24.com', 'emailfake.com', '1secmail.com',
  '1secmail.net', '1secmail.org', 'discard.ml', 'dayrep.com', 'inboxkitten.com',
  'emailtemporario.net', 'mail-temporaire.fr', 'moakt.com', 'mohmal.com', 'moncourrier.fr',
  'monemail.fr', 'jetable.fr', 'jetable.net', 'laposte.net', 'lettheme.com',
  'livemail.pro', 'mail-temporaire.fr', 'moamail.com', 'mytrashmail.com', 'objdis.com',
  'rcpt.at', 'rhyta.com', 'sneakemail.com', 'sofimail.com', 'sofort-mail.de',
  'spam.la', 'spambox.us', 'spamgourmet.com', 'spamhole.com', 'spamify.com', 'spamslicer.com'
]);

export function isDisposableDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const d = domain.toLowerCase();
  if (DISPOSABLE_DOMAINS.has(d)) return true;
  return [...DISPOSABLE_DOMAINS].some((known) => d.endsWith('.' + known));
}

/**
 * Keep only the characters that can appear in a mailbox name.
 *
 * A name that was read from a page can contain spaces and punctuation. An
 * address is never built from those: the result would not be a valid address
 * at all.
 */
function sanitizeNamePart(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9'.-]/g, '')
    .replace(/^[.'-]+|[.'-]+$/g, '');
}

/** Candidate mailbox patterns inferred from a person's name and company domain. */
export function inferEmailPatterns(firstName: string, lastName: string, domain: string): string[] {
  const f = sanitizeNamePart(firstName);
  const l = sanitizeNamePart(lastName);
  if (!f || !l || !domain) return [];
  // A mailbox is not built from a name that is obviously page furniture.
  if (f.length < 2 || l.length < 2 || f.length > 20 || l.length > 20) return [];
  const fi = f[0];
  const li = l[0];
  const patterns = [
    `${f}.${l}@${domain}`,
    `${f}@${domain}`,
    `${f}${l}@${domain}`,
    `${fi}${l}@${domain}`,
    `${fi}.${l}@${domain}`,
    `${f}${li}@${domain}`,
    `${l}.${f}@${domain}`,
    `${l}${f}@${domain}`,
    `${f}_${l}@${domain}`,
    `${f}-${l}@${domain}`,
  ];
  return [...new Set(patterns)].filter((candidate) => isValidEmailSyntax(candidate));
}
