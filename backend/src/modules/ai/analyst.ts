import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { isMinimaxAvailable, minimaxJson } from '../../integrations/minimax/minimax.js';
import type { SignalType } from '../signals/detector.js';

const log = logger.child('analyst');

export interface AiSignal {
  type: string;
  evidence: string;
  sourceUrl: string | null;
  interpretation: string;
  relevance: number;
  confidence: number;
}

export interface ResearchAnalysis {
  companySummary: string | null;
  personSummary: string | null;
  buyingSignals: AiSignal[];
  outreachAngle: string | null;
  missingInformation: string[];
  aiStatus: 'completed' | 'no_model' | 'failed' | 'unparseable';
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** URLs the model cited that are not in the retrieved research. They are dropped. */
  rejectedUrls: string[];
}

interface RawAnalysis {
  company_summary?: string;
  person_summary?: string;
  buying_signals?: { type?: string; evidence?: string; source_url?: string; interpretation?: string; relevance?: number; confidence?: number }[];
  outreach_angle?: string;
  missing_information?: string[];
}

const SYSTEM_PROMPT = [
  'You are a GTM research analyst. You receive verified research records that were retrieved from public sources.',
  'Use only the facts in the records. Never invent a fact, a metric or a URL.',
  'Every source_url you return must be copied exactly from the provided records.',
  'Interpretations are hypotheses, not confirmed pain points.',
  'Respond with a single JSON object and nothing else.',
].join(' ');

const KNOWN_SIGNAL_TYPES: SignalType[] = [
  'hiring_expansion',
  'funding_announcement',
  'new_leadership',
  'market_expansion',
  'technology_adoption',
];

export function isKnownSignalType(value: string): value is SignalType {
  return (KNOWN_SIGNAL_TYPES as string[]).includes(value);
}

/**
 * Ask MiniMax to interpret the research records (Part 2, section 18).
 *
 * Every cited URL is validated against the retrieved research records. A URL
 * that was not retrieved is dropped and reported, so the model can never
 * introduce a source that does not exist.
 */
export async function analyzeResearch(input: {
  companyName: string;
  companyDomain: string | null;
  companyIndustry: string | null;
  companyDescription: string | null;
  contactName: string | null;
  contactTitle: string | null;
  icpName: string | null;
  productName: string | null;
  productDescription: string | null;
  valueProposition: string | null;
  sources: { title: string | null; url: string; publishedAt: string | null; snippet: string | null }[];
  deterministicSignals: { type: string; title: string; evidence: string; sourceUrl: string }[];
}): Promise<ResearchAnalysis> {
  const base: ResearchAnalysis = {
    companySummary: null,
    personSummary: null,
    buyingSignals: [],
    outreachAngle: null,
    missingInformation: [],
    aiStatus: 'no_model',
    model: null,
    promptTokens: null,
    completionTokens: null,
    rejectedUrls: [],
  };

  if (!isMinimaxAvailable()) {
    return base;
  }

  const allowedUrls = new Set(input.sources.map((source) => source.url));
  const prompt = [
    'Company: ' + input.companyName + (input.companyDomain ? ' (' + input.companyDomain + ')' : ''),
    'Industry: ' + (input.companyIndustry || 'unknown'),
    'Description: ' + (input.companyDescription || 'unknown'),
    'Contact: ' + (input.contactName || 'unknown') + ' - ' + (input.contactTitle || 'unknown title'),
    'ICP: ' + (input.icpName || 'not set'),
    'Product being sold: ' + (input.productName || 'not set') + ' - ' + (input.productDescription || 'not set'),
    'Value proposition: ' + (input.valueProposition || 'not set'),
    '',
    'Retrieved research records (these are the only allowed sources):',
    JSON.stringify(
      input.sources.map((source) => ({
        title: source.title,
        url: source.url,
        published_at: source.publishedAt,
        content: (source.snippet || '').slice(0, 600),
      })),
      null,
      2,
    ),
    '',
    'Signals already detected by the deterministic engine (verify or refine them):',
    JSON.stringify(input.deterministicSignals, null, 2),
    '',
    'Return JSON with keys: company_summary, person_summary, buying_signals, outreach_angle, missing_information.',
    'Each buying signal needs: type, evidence, source_url (copied from the records), interpretation, relevance (0-100), confidence (0-100).',
  ].join('\n');

  const result = await minimaxJson<RawAnalysis>(SYSTEM_PROMPT, prompt, { temperature: 0.2, maxTokens: 2048 });
  if (!result.data) {
    return { ...base, aiStatus: result.error === 'MINIMAX_API_KEY not configured' ? 'no_model' : 'unparseable', model: result.model };
  }

  const data = result.data;
  const rejectedUrls: string[] = [];
  const signals: AiSignal[] = [];
  for (const signal of data.buying_signals ?? []) {
    const url = typeof signal.source_url === 'string' ? signal.source_url.trim() : null;
    if (url && !allowedUrls.has(url)) {
      rejectedUrls.push(url);
      continue;
    }
    if (!signal.evidence || !String(signal.evidence).trim()) continue;
    signals.push({
      type: String(signal.type || 'hiring_expansion'),
      evidence: String(signal.evidence).slice(0, 600),
      sourceUrl: url,
      interpretation: String(signal.interpretation || '').slice(0, 600),
      relevance: Math.max(0, Math.min(100, Math.round(Number(signal.relevance ?? 0)))),
      confidence: Math.max(0, Math.min(100, Math.round(Number(signal.confidence ?? 0)))),
    });
  }

  if (rejectedUrls.length) {
    log.warn('dropped source urls that were not retrieved', { count: rejectedUrls.length });
  }

  return {
    companySummary: data.company_summary ? String(data.company_summary).slice(0, 1200) : null,
    personSummary: data.person_summary ? String(data.person_summary).slice(0, 1200) : null,
    buyingSignals: signals,
    outreachAngle: data.outreach_angle ? String(data.outreach_angle).slice(0, 600) : null,
    missingInformation: Array.isArray(data.missing_information)
      ? data.missing_information.map((item) => String(item).slice(0, 200)).slice(0, 20)
      : [],
    aiStatus: 'completed',
    model: result.model,
    promptTokens: result.usage?.promptTokens ?? null,
    completionTokens: result.usage?.completionTokens ?? null,
    rejectedUrls,
  };
}
