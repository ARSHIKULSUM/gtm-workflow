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
