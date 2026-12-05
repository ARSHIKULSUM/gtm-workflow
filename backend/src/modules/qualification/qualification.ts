import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { env } from '../../config/env.js';
import { minimaxJson, isMinimaxAvailable } from '../../integrations/minimax/minimax.js';
import { getIcp, defaultWeights } from '../icp/icp.service.js';
import { suppressionReason } from '../suppression/suppression.js';
import { jobTitleMatches, readJobTitle } from '../../utils/job-title.js';

const log = logger.child('qualification');

export type QualificationCategory = 'qualified' | 'needs_review' | 'not_qualified' | 'pending';

export interface ScoreComponent {
  key: string;
  label: string;
  weight: number;
  score: number;
  earned: number;
  reason: string;
  missing: boolean;
}

export interface QualificationResult {
  contactId: string;
  companyId: string;
  icpProfileId: string;
  score: number;
  deterministicScore: number;
  aiScore: number | null;
  category: QualificationCategory;
  reasoning: string;
  evidence: string[];
  missingFields: string[];
  confidence: number;
  aiStatus: string;
  excludedReason: string | null;
  components: ScoreComponent[];
}

const COUNTRY_ALIASES: Record<string, string> = {
  us: 'united states',
  usa: 'united states',
  'united states of america': 'united states',
  uk: 'united kingdom',
  'great britain': 'united kingdom',
};

function normalizeCountry(value: string | null | undefined): string {
  if (!value) return '';
  const lower = value.trim().toLowerCase();
  return COUNTRY_ALIASES[lower] || lower;
}

function listMatch(targets: string[] | undefined | null, value: string | null | undefined): number {
  if (!targets || !targets.length || !value) return 0;
  const lower = value.toLowerCase();
  for (const target of targets) {
    const needle = target.toLowerCase().trim();
    if (!needle) continue;
    if (lower === needle) return 1;
    if (lower.includes(needle) || needle.includes(lower)) return 0.9;
  }
  return 0;
}

function component(key: string, label: string, weight: number, ratio: number, reason: string, missing = false): ScoreComponent {
  const earned = Math.round(weight * Math.max(0, Math.min(1, ratio)));
  return { key, label, weight, score: Math.round(ratio * 100), earned, reason, missing };
}

/**
 * Summary of the buying signals that apply to a contact.
 *
 * The signals themselves are produced by the Part 2 research engine and stored
 * in `buying_signals`. This interface keeps `scoreDeterministically` a pure
 * function: the caller collects the rows, the scorer only turns them into a
 * ratio.
 */
export interface BuyingSignalSummary {
  /** Number of signals that are not dismissed. */
  count: number;
  /** Highest priority score among those signals (0-100). */
  bestPriority: number;
  /** Number of signals a human has accepted. */
  acceptedCount: number;
}

/**
 * Transparent ratio for the buying signal component.
 *
 * Strength (the best signal's priority) carries 60% and breadth (how many
 * signals were detected) carries 40%. With no signals the component stays at
 * zero and is flagged as missing, which is how Part 1 behaved before the
 * Part 2 research engine existed.
 */
function buyingSignalRatio(signals?: BuyingSignalSummary | null): { ratio: number; reason: string; missing: boolean } {
  if (!signals || signals.count === 0) {
    return {
      ratio: 0,
      reason: 'no buying signals detected yet - the Part 2 research engine has not run for this contact',
      missing: true,
    };
  }
  const strength = Math.min(1, Math.max(0, signals.bestPriority) / 100);
  const breadth = Math.min(3, signals.count) / 3;
  const ratio = Math.min(1, 0.6 * strength + 0.4 * breadth);
  return {
    ratio,
    reason:
      signals.count +
      ' buying signal(s) detected, best priority ' +
      signals.bestPriority +
      ' (' +
      signals.acceptedCount +
      ' accepted by a human)',
    missing: false,
  };
}

export function scoreDeterministically(
  contact: typeof schema.contacts.$inferSelect,
  company: typeof schema.companies.$inferSelect,
  icp: typeof schema.icpProfiles.$inferSelect,
  signals?: BuyingSignalSummary | null,
): { score: number; components: ScoreComponent[]; missingFields: string[]; excludedReason: string | null } {
  const weights = { ...defaultWeights(), ...(icp.weights ?? {}) } as Record<string, number>;
  const components: ScoreComponent[] = [];
  const missingFields: string[] = [];

  const haystack = [company.industry, company.subIndustry, company.description, company.name].filter(Boolean).join(' ').toLowerCase();
  let excludedReason: string | null = null;
  for (const term of [...(icp.excludedIndustries || []), ...(icp.excludedCompanyTypes || [])]) {
    const needle = term.toLowerCase().trim();
    if (needle && haystack.includes(needle)) {
      excludedReason = 'excluded by ICP rule: ' + term;
      break;
    }
  }
  if (!excludedReason) {
    const suppressed = suppressionReason(contact.email);
    if (suppressed) {
      excludedReason = 'suppressed (opt-out): ' + suppressed;
    }
  }
  if (!excludedReason) {
    const title = (contact.jobTitle || '').toLowerCase();
    for (const excluded of icp.excludedJobTitles || []) {
      const needle = excluded.toLowerCase().trim();
      if (needle && title.includes(needle)) {
        excludedReason = 'excluded job title: ' + excluded;
        break;
      }
    }
  }

  const industryRatio = icp.industry
    ? Math.max(listMatch([icp.industry], company.industry), 0.85 * listMatch([icp.subIndustry || ''], company.subIndustry))
    : 1;
  if (icp.industry && !company.industry) missingFields.push('industry');
  components.push(component('industry', 'Industry match', weights.industry, industryRatio,
    company.industry ? 'company industry: ' + company.industry : 'company industry unknown',
    Boolean(icp.industry) && !company.industry));

  let sizeRatio = 1;
  let sizeReason = 'no employee range configured';
  if (icp.employeeMin !== null || icp.employeeMax !== null) {
    if (company.employeeCount === null || company.employeeCount === undefined) {
      sizeRatio = 0;
      sizeReason = 'employee count unknown';
      missingFields.push('employeeCount');
    } else {
      const min = icp.employeeMin || 0;
      const max = icp.employeeMax || Number.MAX_SAFE_INTEGER;
      if (company.employeeCount >= min && company.employeeCount <= max) {
        sizeRatio = 1;
        sizeReason = company.employeeCount + ' employees is within ' + min + '-' + max;
      } else {
        const distance = company.employeeCount < min ? min - company.employeeCount : company.employeeCount - max;
        sizeRatio = distance <= (max - min) * 0.5 ? 0.4 : 0;
        sizeReason = company.employeeCount + ' employees is outside ' + min + '-' + max;
      }
    }
  }
  components.push(component('companySize', 'Company size match', weights.companySize, sizeRatio, sizeReason,
    Boolean(icp.employeeMin || icp.employeeMax) && (company.employeeCount === null || company.employeeCount === undefined)));

  let geoRatio = 1;
  let geoReason = 'no country filter configured';
  if (icp.country) {
    if (!company.country) {
      geoRatio = 0;
      geoReason = 'company country unknown';
      missingFields.push('country');
    } else if (normalizeCountry(company.country) === normalizeCountry(icp.country)) {
      geoRatio = 1;
      geoReason = 'company is based in ' + company.country;
    } else {
      geoRatio = 0;
      geoReason = 'company is based in ' + company.country + ', ICP requires ' + icp.country;
    }
  }
  components.push(component('geography', 'Geography match', weights.geography, geoRatio, geoReason,
    Boolean(icp.country) && !company.country));

  let revenueRatio = 1;
  let revenueReason = 'no revenue range configured';
  if (icp.revenueMin !== null || icp.revenueMax !== null) {
    if (company.revenueEstimate === null || company.revenueEstimate === undefined) {
      revenueRatio = 0;
      revenueReason = 'revenue not publicly available';
      missingFields.push('revenueEstimate');
    } else {
      const min = icp.revenueMin || 0;
      const max = icp.revenueMax || Number.MAX_SAFE_INTEGER;
      revenueRatio = company.revenueEstimate >= min && company.revenueEstimate <= max ? 1 : 0;
      revenueReason = 'estimated revenue ' + company.revenueEstimate;
    }
  }
  components.push(component('revenue', 'Revenue match', weights.revenue, revenueRatio, revenueReason,
    Boolean(icp.revenueMin || icp.revenueMax) && !company.revenueEstimate));

  const icpTech = icp.technologies || [];
  let techRatio = 1;
  let techReason = 'no technology filter configured';
  if (icpTech.length) {
    const detected = (company.technologies || []) as string[];
    if (!detected.length) {
      techRatio = 0;
      techReason = 'no technologies detected on the company website';
      missingFields.push('technologies');
    } else {
      const hits = icpTech.filter((tech) => detected.some((d) =>
        d.toLowerCase().includes(tech.toLowerCase()) || tech.toLowerCase().includes(d.toLowerCase())));
      techRatio = hits.length / icpTech.length;
      techReason = hits.length + ' of ' + icpTech.length + ' target technologies detected (' + hits.join(', ') + ')';
    }
  }
  components.push(component('technology', 'Technology match', weights.technology, techRatio, techReason,
    icpTech.length > 0 && !(company.technologies || []).length));

  const targets = icp.targetJobTitles || [];
  let roleRatio = 1;
  let roleReason = 'no target roles configured';
  if (targets.length) {
    if (!contact.jobTitle) {
      roleRatio = 0;
      roleReason = 'job title unknown';
      missingFields.push('jobTitle');
    } else {
      const read = readJobTitle(contact.jobTitle);
      const matched = read.readable ? jobTitleMatches(targets, contact.jobTitle) : null;
      if (!read.readable) {
        roleRatio = 0;
        roleReason = 'title does not name a role: ' + contact.jobTitle;
        missingFields.push('jobTitle');
      } else {
        roleRatio = matched ? 1 : 0.25;
        roleReason = matched
          ? 'title matches ICP targets: ' + contact.jobTitle
          : 'title does not match ICP targets: ' + contact.jobTitle;
      }
    }
  }
  components.push(component('decisionMakerRole', 'Decision-maker role', weights.decisionMakerRole, roleRatio, roleReason,
    targets.length > 0 && !contact.jobTitle));

  const signalScore = buyingSignalRatio(signals);
  components.push(component('buyingSignal', 'Buying signals', weights.buyingSignal, signalScore.ratio,
    signalScore.reason, signalScore.missing));

  const score = components.reduce((total, c) => total + c.earned, 0);
  return { score, components, missingFields, excludedReason };
}

interface AiQualification {
  industry_fit: string;
  role_fit: string;
  company_type: string;
  qualitative_score: number;
  reasoning: string;
  supporting_evidence: string[];
  missing_fields: string[];
  suggested_data: string[];
  confidence: number;
}

const SYSTEM_PROMPT = [
  'You are a GTM analyst qualifying a lead against a saved Ideal Customer Profile (ICP).',
  'Use only the facts provided in the prompt. Never invent company facts, metrics or URLs.',
  'If the provided data is insufficient, say so in missing_fields and lower your confidence.',
  'Respond with a single JSON object and nothing else.',
].join(' ');

/**
 * Collect the buying signals that apply to a contact. Dismissed signals are
 * ignored: a human has decided they are not relevant.
 */
function summarizeContactSignals(contactId: string): BuyingSignalSummary {
  const rows = db
    .select()
    .from(schema.buyingSignals)
    .where(eq(schema.buyingSignals.contactId, contactId))
    .all()
    .filter((signal) => signal.status !== 'dismissed' && signal.status !== 'superseded');

  // The same evidence can be detected in more than one run, so signals are
  // counted once: the same type from the same source is the same signal.
  const distinct = new Map<string, typeof rows[number]>();
  for (const signal of rows) {
    const key = signal.signalType + '|' + (signal.sourceUrl ?? signal.title);
    const existing = distinct.get(key);
    if (!existing || (signal.priorityScore ?? 0) > (existing.priorityScore ?? 0)) {
      distinct.set(key, signal);
    }
  }
  const signals = [...distinct.values()];

  return {
    count: signals.length,
    bestPriority: signals.reduce((max, signal) => Math.max(max, signal.priorityScore ?? 0), 0),
    acceptedCount: signals.filter((signal) => signal.status === 'accepted').length,
  };
}

export async function qualifyContact(contactId: string, icpId: string): Promise<QualificationResult> {
  const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, contactId)).get();
  if (!contact) throw new Error('Contact not found: ' + contactId);
  const icp = getIcp(icpId);
  if (!icp) throw new Error('ICP profile not found: ' + icpId);
  const company = contact.companyId
    ? db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get()
    : undefined;
  if (!company) throw new Error('Contact is not linked to a company');

  const deterministic = scoreDeterministically(contact, company, icp, summarizeContactSignals(contact.id));
  const evidence: string[] = [
    'Company: ' + company.name + (company.domain ? ' (' + company.domain + ')' : ''),
    'Industry: ' + (company.industry || 'unknown'),
    'Employees: ' + (company.employeeCount || 'unknown'),
    'Country: ' + (company.country || 'unknown'),
    'Technologies: ' + (((company.technologies || []) as string[]).join(', ') || 'none detected'),
    'Contact: ' + contact.fullName + ' - ' + (contact.jobTitle || 'unknown title'),
  ];

  let aiScore: number | null = null;
  let aiReasoning = '';
  let aiEvidence: string[] = [];
  let aiMissing: string[] = [];
  let aiConfidence = 0;
  let aiStatus = 'skipped';

  if (isMinimaxAvailable()) {
    const prompt = [
      'ICP profile:',
      JSON.stringify({
        industry: icp.industry,
        subIndustry: icp.subIndustry,
        country: icp.country,
        employee_range: [icp.employeeMin, icp.employeeMax],
        technologies: icp.technologies,
        keywords: icp.keywords,
        excluded_industries: icp.excludedIndustries,
        excluded_company_types: icp.excludedCompanyTypes,
        target_job_titles: icp.targetJobTitles,
        seniority_levels: icp.seniorityLevels,
        departments: icp.departments,
      }, null, 2),
      '',
      'Company profile:',
      JSON.stringify({
        name: company.name,
        domain: company.domain,
        website: company.website,
        industry: company.industry,
        sub_industry: company.subIndustry,
        description: company.description,
        products: company.products,
        headquarters: company.headquarters,
        country: company.country,
        employees: company.employeeCount,
        revenue_estimate: company.revenueEstimate,
        funding_stage: company.fundingStage,
        technologies: company.technologies,
        linkedin: company.linkedinUrl,
      }, null, 2),
      '',
      'Contact profile:',
      JSON.stringify({
        name: contact.fullName,
        job_title: contact.jobTitle,
        department: contact.department,
        seniority: contact.seniority,
        location: contact.location,
        email_status: contact.emailVerificationStatus,
      }, null, 2),
      '',
      'Return JSON with keys: industry_fit, role_fit, company_type, qualitative_score (0-100),',
      'reasoning, supporting_evidence (array of strings), missing_fields (array), suggested_data (array), confidence (0-100).',
    ].join('\n');

    const result = await minimaxJson<AiQualification>(SYSTEM_PROMPT, prompt);
    if (result.data) {
      aiStatus = 'ok';
      aiScore = Math.max(0, Math.min(100, Math.round(result.data.qualitative_score || 0)));
      aiReasoning = result.data.reasoning || '';
      aiEvidence = Array.isArray(result.data.supporting_evidence) ? result.data.supporting_evidence : [];
      aiMissing = Array.isArray(result.data.missing_fields) ? result.data.missing_fields : [];
      aiConfidence = Math.max(0, Math.min(100, Math.round(result.data.confidence || 0)));
    } else {
      aiStatus = result.error ? 'unavailable: ' + result.error : 'unavailable';
    }
  } else {
    aiStatus = 'no credentials configured - deterministic scoring only';
  }

  const missingFields = Array.from(new Set([...deterministic.missingFields, ...aiMissing]));
  const criticalMissing = deterministic.components.filter((c) => c.missing && c.key !== 'buyingSignal').map((c) => c.key);

  let score = deterministic.score;
  if (aiScore !== null) score = Math.round(deterministic.score * 0.7 + aiScore * 0.3);

  let category: QualificationCategory;
  if (deterministic.excludedReason) {
    category = 'not_qualified';
} else if (criticalMissing.length > 0) {
    category = 'pending';
} else if (score >= env.QUAL_QUALIFIED_THRESHOLD) {
    category = 'qualified';
} else if (score >= env.QUAL_REVIEW_THRESHOLD) {
    category = 'needs_review';
} else {
    category = 'not_qualified';
}

  const reasoningParts = [
    deterministic.components.map((c) => c.label + ': ' + c.reason + ' (' + c.earned + '/' + c.weight + ')'),
    aiReasoning ? 'MiniMax analysis: ' + aiReasoning : 'MiniMax analysis unavailable - deterministic rules only.',
  ];

  const allEvidence = Array.from(new Set([...evidence, ...aiEvidence]));
  const confidence = aiScore !== null
    ? Math.round(deterministic.score * 0.6 + aiConfidence * 0.4)
    : Math.min(70, deterministic.score);

  db.update(schema.qualificationScores).set({ isCurrent: false }).where(eq(schema.qualificationScores.contactId, contactId)).run();
  db.insert(schema.qualificationScores)
    .values({
      id: newId('qual'),
      contactId,
      companyId: company.id,
      icpProfileId: icpId,
      score,
      deterministicScore: deterministic.score,
      aiScore,
      category,
      reasoning: reasoningParts.join('\n'),
      evidence: allEvidence,
      missingFields,
      confidence,
      aiModel: aiScore !== null ? env.MINIMAX_MODEL : null,
      aiStatus,
      excludedReason: deterministic.excludedReason,
      isCurrent: true,
    })
    .run();

  log.info('contact qualified', { contactId, score, category, aiStatus });
  return {
    contactId,
    companyId: company.id,
    icpProfileId: icpId,
    score,
    deterministicScore: deterministic.score,
    aiScore,
    category,
    reasoning: reasoningParts.join('\n'),
    evidence: allEvidence,
    missingFields,
    confidence,
    aiStatus,
    excludedReason: deterministic.excludedReason,
    components: deterministic.components,
  };
}
