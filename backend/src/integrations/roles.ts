/**
 * The words that mark a job posting as a revenue-facing role.
 *
 * The signal detector needs them to turn postings into hiring signals and the
 * job board provider needs them to find the companies that hire revenue roles.
 * Both need the same definition, so it lives in one place.
 */
export const REVENUE_ROLE_TERMS = [
  'sales',
  'marketing',
  'revenue',
  'revops',
  'revenue operations',
  'business development',
  'customer success',
  'partnerships',
  'demand generation',
  'sdr',
  'account executive',
] as const;

/** True when the text names a revenue-facing function. */
export function isRevenueRole(value: string | null | undefined): boolean {
  if (!value) return false;
  const lower = value.toLowerCase();
  return REVENUE_ROLE_TERMS.some((term) => lower.includes(term));
}
