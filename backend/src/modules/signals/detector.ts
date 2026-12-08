import type { ResearchSourceItem } from '../../integrations/research/types.js';
import { isRevenueRole } from '../../integrations/roles.js';

export { isRevenueRole };

/**
 * Buying signal detection engine (Part 2, section 17).
 *
 * The engine does not summarise research, it looks for concrete evidence that
 * a company may need the product that is being sold. Every signal keeps the
 * source URL and the sentence that produced it, so a reviewer can check it.
 *
 * The interpretations are hypotheses, never confirmed pain points.
 */

export type SignalType =
  | 'hiring_expansion'
  | 'hiring_sales_team'
  | 'hiring_revops'
  | 'expanding_teams'
  | 'funding_announcement'
  | 'new_leadership'
  | 'market_expansion'
  | 'technology_adoption';

export interface SignalCandidate {
  signalType: SignalType;
  title: string;
  description: string;
  evidence: string;
  sourceUrl: string;
  sourceTitle: string | null;
  publishedAt: string | null;
}

export interface SignalContext {
  /** Departments the ICP cares about, e.g. sales, revenue. */
  targetDepartments: string[];
  /** Job titles the ICP cares about, e.g. VP Sales. */
  targetTitles: string[];
  /** Technologies the ICP cares about. */
  targetTechnologies: string[];
  /** Technologies already detected on the company website. */
  detectedTechnologies: string[];
}

const FUNDING_PATTERN = /\b(raised|raises|raising|funding round|seed round|pre-seed|series [a-e]|investment|invested in|secured funding|valuation)\b/i;
const LEADERSHIP_PATTERN = /\b(joins|joined|joining|appointed|appointed as|named (as|to)|steps down|new (ceo|cro|cto|cfo|coo|cmo|cpo|chief|vp|vice president)|hires as|welcome)\b/i;
const EXPANSION_PATTERN = /\b(expanding to|expands into|expansion into|new market|opening (an )?office|enter(ing)? (the )?[a-z ]{3,20} market|launch(es|ing)? in|international expansion|global expansion|new region)\b/i;
const ADOPTION_PATTERN = /\b(adopts|adopted|implements|implemented|migrat(e|es|ing) to|switches? to|moves? to|deploys|deployed|rolls out|rolled out|partners with|partnered with|integrates with|replaces)\b/i;

function tokens(value: string): string[] {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function matchesAny(haystack: string, needles: string[]): boolean {
  if (!needles.length) return false;
  const lower = haystack.toLowerCase();
  return needles.some((needle) => needle && lower.includes(needle.toLowerCase()));
}

function sentenceAround(text: string, pattern: RegExp): string | null {
  const match = pattern.exec(text);
  if (!match) return null;
  const start = Math.max(0, match.index - 160);
  const end = Math.min(text.length, match.index + match[0].length + 200);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

/** Evidence quality by source type: first-party material beats third-party news. */
export function evidenceQualityFor(source: ResearchSourceItem): number {
  const base: Record<string, number> = {
    news: 85,
    blog: 80,
    careers: 85,
    job: 80,
    profile: 70,
    web: 60,
    encyclopedia: 55,
    rss: 70,
  };
  let score = base[source.sourceType] ?? 55;
  if (source.publishedAt) score += 5;
  if (!source.snippet || source.snippet.length < 80) score -= 15;
  return Math.max(10, Math.min(95, score));
}

/** Recency score from the publication date. Unknown dates stay low. */
export function recencyScoreFor(publishedAt: string | null, now = Date.now()): number {
  if (!publishedAt) return 25;
  const time = new Date(publishedAt).getTime();
  if (Number.isNaN(time)) return 25;
  const days = (now - time) / (1000 * 60 * 60 * 24);
  if (days < 0) return 100;
  if (days < 30) return 100;
  if (days < 90) return 85;
  if (days < 365) return 70;
  if (days < 730) return 55;
  return 35;
}

/**
 * Detect buying signals from the collected research sources.
 * Pure function: the same sources always produce the same signals.
 */
export function detectSignals(sources: ResearchSourceItem[], context: SignalContext): SignalCandidate[] {
  const candidates: SignalCandidate[] = [];

  // ---- Signal 1: hiring expansion -----------------------------------------
  const jobs = sources.filter((source) => source.sourceType === 'job');
  const revenueJobs = jobs.filter((job) => isRevenueRole((job.title ?? '') + ' ' + (job.snippet ?? '')));
  // One open revenue role is a hiring signal.
  //
  // The careers sweep has always read it that way: a careers page that names
  // one sales role is a company that is hiring. The research path asked for
  // two, so the same page gave two different answers depending on which
  // part of the system read it, and a company with one open Account
  // Executive was reported as having no hiring signal at all.
  const hiring = hiringCandidate(
    revenueJobs.map((job) => ({ title: job.title ?? null, url: job.url, publishedAt: job.publishedAt })),
    1,
  );
  if (hiring) {
    candidates.push(hiring);
  } else {
    const hiringNews = sources.find(
      (source) => source.sourceType === 'news' || source.sourceType === 'blog'
        ? /\b(hiring|hiring team|join our team|we are growing|expanding the team)\b/i.test((source.title ?? '') + ' ' + (source.snippet ?? ''))
        : false,
    );
    if (hiringNews && revenueJobs.length >= 1) {
      candidates.push({
        signalType: 'hiring_expansion',
        title: 'Announced hiring while the team grows',
        description: 'The company published a hiring announcement together with open positions.',
        evidence: (hiringNews.snippet ?? hiringNews.title ?? '').slice(0, 400),
        sourceUrl: hiringNews.url,
        sourceTitle: hiringNews.title,
        publishedAt: hiringNews.publishedAt,
      });
    }
  }

  // ---- Signal 2: funding announcement --------------------------------------
  for (const source of sources) {
    if (source.sourceType === 'job' || source.sourceType === 'careers') continue;
    const haystack = (source.title ?? '') + ' ' + (source.snippet ?? '');
    if (!FUNDING_PATTERN.test(haystack)) continue;
    const evidence = sentenceAround(haystack, FUNDING_PATTERN);
    if (!evidence) continue;
    candidates.push({
      signalType: 'funding_announcement',
      title: 'Announced a funding round',
      description: 'A public source describes a funding event for this company.',
      evidence: evidence.slice(0, 400),
      sourceUrl: source.url,
      sourceTitle: source.title,
      publishedAt: source.publishedAt,
    });
    break;
  }

  // ---- Signal 3: new leadership -------------------------------------------
  for (const source of sources) {
    if (source.sourceType === 'job' || source.sourceType === 'careers') continue;
    const haystack = (source.title ?? '') + ' ' + (source.snippet ?? '');
    if (!LEADERSHIP_PATTERN.test(haystack)) continue;
    if (!/\b(ceo|cro|cto|cfo|coo|cmo|cpo|chief|vice president|vp|head of|founder|president)\b/i.test(haystack)) continue;
    const evidence = sentenceAround(haystack, LEADERSHIP_PATTERN);
    if (!evidence) continue;
    candidates.push({
      signalType: 'new_leadership',
      title: 'New leadership appointment',
      description: 'A public source mentions a new appointment in a leadership role.',
      evidence: evidence.slice(0, 400),
      sourceUrl: source.url,
      sourceTitle: source.title,
      publishedAt: source.publishedAt,
    });
    break;
  }

  // ---- Signal 4: new market expansion --------------------------------------
  for (const source of sources) {
    if (source.sourceType === 'job' || source.sourceType === 'careers') continue;
    const haystack = (source.title ?? '') + ' ' + (source.snippet ?? '');
    if (!EXPANSION_PATTERN.test(haystack)) continue;
    const evidence = sentenceAround(haystack, EXPANSION_PATTERN);
    if (!evidence) continue;
    candidates.push({
      signalType: 'market_expansion',
      title: 'Expanding into a new market',
      description: 'A public source describes a geographical or market expansion.',
      evidence: evidence.slice(0, 400),
      sourceUrl: source.url,
      sourceTitle: source.title,
      publishedAt: source.publishedAt,
    });
    break;
  }

  // ---- Signal 5: technology adoption ---------------------------------------
  const knownTech = context.detectedTechnologies.map((tech) => tech.toLowerCase());
  for (const source of sources) {
    if (source.sourceType === 'job' || source.sourceType === 'careers') continue;
    const haystack = (source.title ?? '') + ' ' + (source.snippet ?? '');
    if (!ADOPTION_PATTERN.test(haystack)) continue;
    const evidence = sentenceAround(haystack, ADOPTION_PATTERN);
    if (!evidence) continue;
    const mentioned = knownTech.filter((tech) => haystack.toLowerCase().includes(tech));
    const adoptionTech = mentioned.length
      ? mentioned
      : context.detectedTechnologies.filter((tech) => haystack.toLowerCase().includes(tech.toLowerCase())).map((tech) => tech.toLowerCase());
    candidates.push({
      signalType: 'technology_adoption',
      title: adoptionTech.length
        ? 'Adopted or implemented ' + adoptionTech[0]
        : 'Announced a technology implementation',
      description: adoptionTech.length
        ? 'A public source describes a change around ' + adoptionTech.join(', ') + '.'
        : 'A public source describes a technology implementation.',
      evidence: evidence.slice(0, 400),
      sourceUrl: source.url,
      sourceTitle: source.title,
      publishedAt: source.publishedAt,
    });
    break;
  }

  return candidates;
}

/** A job posting of a company that is hiring. */
export interface HiringJob {
  title: string | null;
  url: string;
  publishedAt: string | null;
}

/**
 * The hiring signal of a company that opens revenue-facing roles.
 *
 * The signal is a hypothesis, never a confirmed pain point: the company may
 * be growing its revenue organisation and need supporting processes.
 */
export function hiringCandidate(jobs: HiringJob[], minRoles = 1): SignalCandidate | null {
  if (jobs.length < minRoles) return null;
  const first = jobs[0];
  if (!first) return null;
  const count = jobs.length;
  const titles = [...new Set(jobs.map((job) => job.title ?? '').filter(Boolean))].slice(0, 6);
  const signalType = hiringSignalType(titles);
  const wording = HIRING_TYPE_WORDS[signalType] ?? 'open';
  return {
    signalType,
    title: 'Hiring ' + count + ' ' + wording + ' ' + (count === 1 ? 'role' : 'roles'),
    description:
      'The company publishes ' +
      count +
      ' open position' +
      (count === 1 ? '' : 's') +
      (titles.length ? ' (' + titles.join(', ') + ')' : '') +
      '.',
    evidence: titles.length ? 'Open positions: ' + titles.join('; ') : 'Open positions found on the careers pages.',
    sourceUrl: first.url,
    sourceTitle: first.title,
    publishedAt: first.publishedAt,
  };
}

/**
 * The kind of hiring a signal stands for.
 *
 * A profile asks for a sales team, a revenue operations team or a team that
 * is growing, so the roles that are open decide which one of them the signal
 * is. A company that opens a backend role is not hiring a revenue team.
 */
export function hiringSignalType(titles: string[]): SignalType {
  const text = titles.join(' ').toLowerCase();
  if (/revenue\s*operations|revops|sales\s*operations/.test(text)) return 'hiring_revops';
  if (
    /\bsales\b|\baccount executive\b|\baccount manager\b|business development|\bgrowth\b|\bmarketing\b|\brevenue\b|customer success|\bgtm\b|go-to-market|\bsdr\b|\bbdr\b/.test(
      text,
    )
  ) {
    return 'hiring_sales_team';
  }
  return 'expanding_teams';
}

/** How the kind of hiring is worded in the title of a signal. */
const HIRING_TYPE_WORDS: Record<string, string> = {
  hiring_revops: 'revenue operations',
  hiring_sales_team: 'sales or growth',
  expanding_teams: 'open',
};

/** Relevance of a signal for the product that is being sold. */
export function relevanceFor(signal: SignalCandidate, context: SignalContext): number {
  switch (signal.signalType) {
    case 'hiring_expansion': {
      const haystack = signal.title + ' ' + signal.evidence;
      if (matchesAny(haystack, context.targetDepartments)) return 90;
      if (matchesAny(haystack, context.targetTitles)) return 85;
      return 65;
    }
    case 'funding_announcement':
      return 70;
    case 'new_leadership': {
      const haystack = signal.title + ' ' + signal.evidence;
      if (matchesAny(haystack, context.targetTitles)) return 85;
      return 60;
    }
    case 'market_expansion':
      return 65;
    case 'hiring_sales_team':
    case 'hiring_revops':
    case 'expanding_teams': {
      const haystack = signal.title + ' ' + signal.evidence;
      if (matchesAny(haystack, context.targetDepartments)) return 90;
      if (matchesAny(haystack, context.targetTitles)) return 85;
      // A company that opens a revenue role is the most direct evidence for
      // a revenue product, even when the profile names no department.
      return signal.signalType === 'expanding_teams' ? 60 : 80;
    }
    case 'technology_adoption': {
      const haystack = signal.title + ' ' + signal.evidence;
      if (matchesAny(haystack, context.targetTechnologies)) return 90;
      if (context.detectedTechnologies.some((tech) => haystack.toLowerCase().includes(tech.toLowerCase()))) return 75;
      return 50;
    }
    default:
      return 50;
  }
}

/**
 * Confidence is a transparent indicator built from the three measured
 * dimensions. It is not a probability.
 */
export function confidenceFor(relevance: number, recency: number, evidenceQuality: number): number {
  const score = 0.4 * relevance + 0.25 * recency + 0.35 * evidenceQuality;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function priorityFor(relevance: number, recency: number, evidenceQuality: number): number {
  const score = 0.45 * relevance + 0.3 * recency + 0.25 * evidenceQuality;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** A hypothesis, never a confirmed pain point. */
export function interpretationFor(signal: SignalCandidate): string {
  switch (signal.signalType) {
    case 'hiring_expansion':
      return 'The company may be expanding its revenue organisation and need supporting processes, systems or prospecting infrastructure.';
    case 'funding_announcement':
      return 'A funding round often precedes scaling, so the company may be preparing to invest in new systems and processes.';
    case 'new_leadership':
      return 'A new leader often reviews processes and tooling in their first months.';
    case 'market_expansion':
      return 'Entering a new market usually creates demand for market research, lead sourcing and prospecting.';
    case 'technology_adoption':
      return 'A change in the revenue technology stack can open a window to discuss complementary tooling.';
    default:
      return 'Potential relevance inferred from public evidence.';
  }
}

export function tokenOverlap(text: string, terms: string[]): number {
  const haystack = tokens(text);
  if (!haystack.length) return 0;
  const wanted = terms.map((term) => term.toLowerCase()).filter(Boolean);
  if (!wanted.length) return 0;
  const hits = wanted.filter((term) => haystack.some((token) => token.includes(term) || term.includes(token)));
  return Math.round((hits.length / wanted.length) * 100);
}
