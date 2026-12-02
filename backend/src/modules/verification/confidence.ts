export type EvidenceMethod = 'observed' | 'inferred' | 'predicted';

export type VerificationStatus =
  | 'verified'
  | 'partially_verified'
  | 'unverified'
  | 'predicted'
  | 'conflicting'
  | 'stale'
  | 'missing'
  | 'invalid';

/** How much a source is trusted for a given field. */
export const SOURCE_AUTHORITY: Record<string, number> = {
  manual: 100,
  dns: 95,
  company_website: 90,
  official_site: 90,
  wikipedia: 80,
  wikidata: 75,
  apollo: 70,
  linkedin_public_page: 70,
  // Optional Apify Actors: a self-reported business listing and a member's own
  // published LinkedIn profile.
  google_maps_apify: 65,
  linkedin_apify: 70,
  hunter: 65,
  wappalyzer: 60,
  signature: 55,
  inferred: 40,
  predicted: 25,
  unknown: 30,
};

export const METHOD_DIRECTNESS: Record<EvidenceMethod, number> = {
  observed: 1,
  inferred: 0.85,
  predicted: 0.6,
};

export interface ConfidenceInput {
  source: string;
  method?: EvidenceMethod;
  retrievedAt?: Date | string | null;
  agreeingSources?: number;
}

export interface ConfidenceBreakdown {
  score: number;
  authority: number;
  recencyFactor: number;
  directness: number;
  agreementBonus: number;
  status: VerificationStatus;
  stale: boolean;
  reasons: string[];
}

function ageInDays(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  return (Date.now() - date.getTime()) / 86_400_000;
}

export function recencyFactor(ageDays: number | null): number {
  if (ageDays === null) return 0.9;
  if (ageDays < 30) return 1;
  if (ageDays < 90) return 0.95;
  if (ageDays < 365) return 0.9;
  if (ageDays < 730) return 0.8;
  return 0.7;
}

/**
 * Transparent 0-100 confidence score.
 * It is a weighted trust indicator, NOT a calibrated probability.
 */
export function computeConfidence(input: ConfidenceInput): ConfidenceBreakdown {
  const reasons: string[] = [];
  const authority = SOURCE_AUTHORITY[input.source] ?? SOURCE_AUTHORITY.unknown ?? 30;
  const ageDays = ageInDays(input.retrievedAt);
  const recency = recencyFactor(ageDays);
  const method = input.method ?? 'observed';
  const directness = METHOD_DIRECTNESS[method];
  const agreeing = Math.max(0, (input.agreeingSources ?? 1) - 1);
  const agreementBonus = Math.min(24, agreeing * 8);

  const base = authority * recency * directness;
  const score = Math.max(0, Math.min(100, Math.round(base) + agreementBonus));

  if (authority >= 90) reasons.push('authoritative primary source');
  else if (authority >= 70) reasons.push('well established public source');
  else reasons.push('weak or indirect source');
  if (method === 'observed') reasons.push('directly observed value');
  else if (method === 'inferred') reasons.push('inferred value');
  else reasons.push('predicted value');
  if (agreeing > 0) reasons.push(agreeing + ' corroborating source(s)');
  if (ageDays !== null && ageDays > 365) reasons.push('older than one year');

  const stale = ageDays !== null && ageDays > 365;
  let status: VerificationStatus;
  if (method === 'predicted') status = 'predicted';
  else if (score >= 80) status = 'verified';
  else if (score >= 55) status = 'partially_verified';
  else status = 'unverified';
  if (stale) status = 'stale';

  return { score, authority, recencyFactor: recency, directness, agreementBonus, status, stale, reasons };
}
