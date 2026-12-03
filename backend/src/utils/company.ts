/**
 * Comparing a company name with the company a record belongs to.
 *
 * The name that a source reports and the name that the workspace holds are
 * rarely the same string: one has a legal suffix, the other does not, and
 * one is abbreviated. The comparison is on the words that carry the meaning.
 */

const COMPANY_STOP_WORDS = new Set([
  'inc', 'inc.', 'llc', 'ltd', 'ltd.', 'limited', 'corp', 'corp.', 'corporation', 'gmbh',
  'ag', 'sa', 'sas', 'bv', 'plc', 'co', 'co.', 'company', 'group', 'holdings', 'technologies',
]);

/** The words of a company name that carry the meaning. */
export function companyTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !COMPANY_STOP_WORDS.has(token));
}

/**
 * True when a reported company plausibly is the company that was searched.
 *
 * A record without a company name is kept: the source did not report one,
 * which is not the same as reporting a different one.
 */
export function companyMatches(currentCompany: string | null | undefined, expected: string): boolean {
  if (!currentCompany) return true;
  const actual = companyTokens(currentCompany);
  const target = companyTokens(expected);
  if (!actual.length || !target.length) return true;
  return actual.some((token) => target.includes(token));
}

/** True when the text names the company. */
export function mentionsCompany(haystack: string, companyName: string): boolean {
  const tokens = companyTokens(companyName);
  if (!tokens.length) return false;
  const lower = haystack.toLowerCase();
  return tokens.some((token) => lower.includes(token));
}
