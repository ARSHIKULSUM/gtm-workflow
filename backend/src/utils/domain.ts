/** Reduce any URL to its registrable host, lowercase and without www. */
export function normalizeDomain(input: string | null | undefined): string {
  if (!input) return '';
  let value = input.trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^[a-z]+:\/\//, '');
  value = value.split('/')[0] ?? '';
  value = value.split('?')[0] ?? '';
  value = value.split('#')[0] ?? '';
  value = value.split('@').pop() ?? '';
  value = value.split(':')[0] ?? '';
  value = value.replace(/^www\./, '');
  value = value.replace(/\.$/, '');
  return value;
}

export function extractDomain(input: string | null | undefined): string {
  return normalizeDomain(input);
}

export function domainFromEmail(email: string | null | undefined): string {
  if (!email || !email.includes('@')) return '';
  return normalizeDomain(email.split('@').pop());
}

export function toWebsiteUrl(domain: string): string {
  if (!domain) return '';
  return domain.startsWith('http') ? domain : `https://${domain}`;
}

/**
 * The website of a company, when the value states one.
 *
 * A website in a data set is sometimes written as a list or with a stray
 * character in front of it: "avid.com avidder.com" or "[http://acme.com".
 * Only the first real link is kept, because the domain of a company is one
 * host.
 */
export function cleanWebsiteUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  const withScheme = text.match(/https?:\/\/[^\s"'<>|,)]+/i);
  const bare = text.match(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[^\s"'<>|,)]*)?/i);
  const raw = withScheme?.[0] ?? bare?.[0] ?? null;
  if (!raw) return null;
  const url = raw.replace(/[.,;:!?'")\]}]+$/, '');
  return url.startsWith('http') ? url : 'https://' + url;
}

/**
 * The domain of a company, when the value states a usable one.
 *
 * A domain that is not a valid host is not stored: a broken domain sends the
 * enrichment to a page that does not exist.
 */
export function domainFromWebsite(value: unknown): string | null {
  const url = cleanWebsiteUrl(value);
  if (!url) return null;
  const domain = normalizeDomain(url);
  return isValidDomain(domain) ? domain : null;
}

export function isValidDomain(domain: string): boolean {
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain);
}

export function registrableDomain(host: string): string {
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const twoLevelTlds = new Set(['co.uk', 'com.au', 'co.nz', 'co.jp', 'com.br', 'co.in']);
  const lastTwo = parts.slice(-2).join('.');
  if (twoLevelTlds.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}
