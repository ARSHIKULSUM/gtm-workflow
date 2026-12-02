import { env } from '../../config/env.js';
import { isSuppressed } from '../suppression/suppression.js';

/**
 * Email quality control (Part 2, section 21).
 *
 * Every check returns a pass/fail with a reason. A failed critical check means
 * the draft is never approved automatically - it is always sent to a human.
 */

export type QualityCheckKey =
  | 'personalization_point'
  | 'sourced'
  | 'recency'
  | 'product_relevance'
  | 'no_unsupported_claims'
  | 'not_generic'
  | 'length'
  | 'cta'
  | 'eligible_contact'
  | 'opt_out';

export interface QualityCheck {
  key: QualityCheckKey;
  label: string;
  passed: boolean;
  critical: boolean;
  detail: string;
}

export interface QualityInput {
  subject: string;
  body: string;
  contactEmail: string | null;
  contactName: string | null;
  companyName: string;
  productName: string | null;
  productTerms: string[];
  evidenceText: string;
  evidenceUrls: string[];
  validatedUrls: string[];
  researchAgeDays: number | null;
  knownSignalTitles: string[];
}

export interface QualityResult {
  score: number;
  checks: QualityCheck[];
  criticalFailures: string[];
  reviewRequired: boolean;
}

const STOP_WORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'company', 'could', 'their', 'there', 'these', 'those', 'which', 'while',
  'would', 'should', 'could', 'thanks', 'thank', 'hello', 'hi', 'team', 'teams', 'with', 'that',
  'this', 'from', 'have', 'been', 'your', 'ours', 'they', 'them', 'what', 'when', 'will', 'just',
  'also', 'more', 'most', 'some', 'than', 'then', 'into', 'over', 'such', 'very', 'make', 'made',
  'need', 'like', 'work', 'works', 'help', 'helps', 'using', 'used', 'want', 'know', 'going',
]);

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
}

/** Distinctive tokens from the evidence corpus - the words that make it personal. */
export function distinctiveTokens(corpus: string): string[] {
  const found = new Set<string>();
  for (const word of words(corpus)) {
    if (word.length < 5) continue;
    if (STOP_WORDS.has(word)) continue;
    found.add(word);
  }
  return [...found];
}

export function countWords(text: string): number {
  return words(text).length;
}

const CTA_PATTERN = /\b(book|schedule|chat|talk|reply|respond|call|free|demo|question|worth|discuss|try|see how|let me know|could we|can we|15|20)\b/i;

function extractNumericClaims(text: string): string[] {
  const patterns = [
    /\d+(?:\.\d+)?\s*%/g,
    /\$\s?\d[\d,.]*/g,
    /\b\d+(?:\.\d+)?x\b/gi,
    /\b\d+(?:\.\d+)?\s*times\b/gi,
    /\bROI\b/gi,
  ];
  const claims: string[] = [];
  for (const pattern of patterns) {
    const matches = text.match(pattern);
    if (matches) claims.push(...matches.map((claim) => claim.trim()));
  }
  return claims;
}

export function scoreEmailQuality(input: QualityInput): QualityResult {
  const checks: QualityCheck[] = [];
  const body = input.body ?? '';
  const subject = input.subject ?? '';
  const full = subject + ' ' + body;

  const corpus = input.evidenceText + ' ' + input.companyName + ' ' + input.knownSignalTitles.join(' ');
  const tokens = distinctiveTokens(corpus);
  const present = tokens.filter((token) => full.toLowerCase().includes(token));

  checks.push({
    key: 'personalization_point',
    label: 'Contains an evidence-backed personalization point',
    passed: present.length >= 1,
    critical: true,
    detail: present.length ? 'Personalization tokens found: ' + present.slice(0, 5).join(', ') : 'No company specific wording found in the draft.',
  });

  const unsupportedUrls = input.evidenceUrls.filter((url) => !input.validatedUrls.includes(url));
  checks.push({
    key: 'sourced',
    label: 'Supporting information is sourced',
    passed: input.evidenceUrls.length > 0 && unsupportedUrls.length === 0,
    critical: true,
    detail:
      unsupportedUrls.length
        ? 'Cited URLs that are not in the stored research: ' + unsupportedUrls.join(', ')
        : input.evidenceUrls.length
          ? input.evidenceUrls.length + ' source URL(s), all present in the research record.'
          : 'The draft cites no source.',
  });

  const age = input.researchAgeDays;
  checks.push({
    key: 'recency',
    label: 'Research is recent enough',
    passed: age !== null && age <= env.OUTREACH_MAX_RESEARCH_AGE_DAYS,
    critical: false,
    detail:
      age === null
        ? 'No research date available.'
        : 'Research is ' + age + ' day(s) old, limit is ' + env.OUTREACH_MAX_RESEARCH_AGE_DAYS + '.',
  });

  const productHit =
    (input.productName ? full.toLowerCase().includes(input.productName.toLowerCase()) : false) ||
    input.productTerms.some((term) => term && full.toLowerCase().includes(term.toLowerCase()));
  checks.push({
    key: 'product_relevance',
    label: 'The product is relevant to the message',
    passed: productHit,
    critical: false,
    detail: productHit ? 'The draft connects to the product profile.' : 'The draft does not connect to the product profile.',
  });

  const claims = extractNumericClaims(body);
  const evidenceClaims = extractNumericClaims(input.evidenceText);
  const unsupported = claims.filter(
    (claim) => !evidenceClaims.some((known) => known.replace(/\s/g, '') === claim.replace(/\s/g, '')),
  );
  checks.push({
    key: 'no_unsupported_claims',
    label: 'No unsupported statistics or claims',
    passed: unsupported.length === 0,
    critical: true,
    detail: unsupported.length ? 'Unsupported claim(s): ' + unsupported.join(', ') : 'No statistics that are not backed by the evidence.',
  });

  checks.push({
    key: 'not_generic',
    label: 'The draft is not generic',
    passed: present.length >= 2,
    critical: false,
    detail: present.length + ' company specific term(s) in the draft, at least 2 are expected.',
  });

  const wordCount = countWords(body);
  checks.push({
    key: 'length',
    label: 'Length is appropriate',
    passed: wordCount >= env.OUTREACH_MIN_WORDS && wordCount <= env.OUTREACH_MAX_WORDS,
    critical: false,
    detail: wordCount + ' words (expected ' + env.OUTREACH_MIN_WORDS + '-' + env.OUTREACH_MAX_WORDS + ').',
  });

  checks.push({
    key: 'cta',
    label: 'Clear call to action',
    passed: CTA_PATTERN.test(body),
    critical: false,
    detail: CTA_PATTERN.test(body) ? 'A call to action was found.' : 'No call to action was found.',
  });

  const hasEmail = Boolean(input.contactEmail && input.contactEmail.includes('@'));
  checks.push({
    key: 'eligible_contact',
    label: 'Contact is eligible for outreach',
    passed: hasEmail,
    critical: true,
    detail: hasEmail ? 'The contact has an email address.' : 'The contact has no email address.',
  });

  const suppressed = isSuppressed(input.contactEmail);
  checks.push({
    key: 'opt_out',
    label: 'Contact has not opted out',
    passed: !suppressed,
    critical: true,
    detail: suppressed ? 'The contact is on the suppression list.' : 'The contact is not suppressed.',
  });

  const weights: Record<QualityCheckKey, number> = {
    personalization_point: 16,
    sourced: 16,
    recency: 8,
    product_relevance: 10,
    no_unsupported_claims: 16,
    not_generic: 8,
    length: 6,
    cta: 8,
    eligible_contact: 6,
    opt_out: 6,
  };

  let earned = 0;
  let total = 0;
  for (const check of checks) {
    const weight = weights[check.key];
    total += weight;
    if (check.passed) earned += weight;
  }
  const score = Math.round((earned / total) * 100);
  const criticalFailures = checks.filter((check) => check.critical && !check.passed).map((check) => check.label);

  return {
    score,
    checks,
    criticalFailures,
    reviewRequired: criticalFailures.length > 0 || env.OUTREACH_APPROVAL_REQUIRED,
  };
}
