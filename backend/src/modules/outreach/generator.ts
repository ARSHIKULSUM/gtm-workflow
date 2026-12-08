import { eq, desc } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { env } from '../../config/env.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { isMinimaxAvailable, minimaxJson } from '../../integrations/minimax/minimax.js';
import { countWords, scoreEmailQuality, type QualityResult } from './quality.js';
import { getIcp } from '../icp/icp.service.js';
import { getActiveProduct, getProduct } from '../product/product.service.js';
import { latestReportForContact, listSignalsForContact } from '../research/agent.js';

const log = logger.child('outreach-generator');

export interface GeneratedDraft {
  id: string;
  contactId: string;
  subject: string;
  body: string;
  personalizationAngle: string;
  supportingEvidence: string[];
  sourceUrls: string[];
  confidence: number;
  generator: 'minimax' | 'deterministic';
  aiStatus: string;
  model: string | null;
  quality: QualityResult;
}

interface RawDraft {
  subject?: string;
  email_body?: string;
  personalization_angle?: string;
  supporting_evidence?: string[];
  source_urls?: string[];
  confidence?: number;
  review_required?: boolean;
}

const SYSTEM_PROMPT = [
  'You are an expert B2B outbound sales copywriter.',
  'Use only the research records and product information provided.',
  'Every claim about the company must be backed by one of the provided records.',
  'Never invent a statistic, a customer result, a case study or a capability.',
  'Never pretend to know the recipient personally and never use generic compliments.',
  'Respond with a single JSON object and nothing else.',
].join(' ');

function firstName(fullName: string | null): string {
  if (!fullName) return 'there';
  const parts = fullName.trim().split(/\s+/);
  return parts[0] || 'there';
}

export function signalSubjectLine(signalType: string, companyName: string): string {
  switch (signalType) {
    case 'hiring_expansion':
    case 'hiring_sales_team':
      return 'Expanding the revenue team at ' + companyName;
    case 'hiring_revops':
      return 'Building the revenue operations team at ' + companyName;
    case 'expanding_teams':
      return 'Growing the team at ' + companyName;
    case 'funding_announcement':
      return companyName + ' after the funding round';
    case 'new_leadership':
      return 'A note for the new leadership at ' + companyName;
    case 'market_expansion':
      return companyName + ' expanding into new markets';
    case 'technology_adoption':
      return companyName + ' and the new revenue stack';
    default:
      return 'A quick note for ' + companyName;
  }
}

/**
 * Deterministic composer used when MiniMax is not configured.
 * It assembles the strongest signal with the product profile. It is clearly
 * labelled as rule based, never as AI output.
 */
export function composeDeterministicDraft(input: {
  contactName: string | null;
  companyName: string;
  signalType: string;
  signalTitle: string;
  signalDescription: string;
  signalEvidence: string;
  signalInterpretation: string;
  sourceUrl: string;
  sourceTitle: string | null;
  confidence: number;
  productName: string | null;
  valueProposition: string | null;
  keyBenefits: string[];
  preferredCta: string | null;
  emailTone: string | null;
}): { subject: string; body: string; angle: string } {
  const greeting = 'Hi ' + firstName(input.contactName) + ',';
  const evidence = input.signalEvidence.replace(/\s+/g, ' ').trim().slice(0, 220);
  const benefit = input.keyBenefits.length ? input.keyBenefits[0]! : input.valueProposition || 'a more reliable way to run outbound';
  const productSentence = input.productName
    ? input.productName + ' is what covers that step: ' + benefit + '.'
    : 'that is usually where ' + benefit + ' matters.';
  const cta = input.preferredCta || 'Is it worth a 15-minute look at how this usually works for teams like yours?';

  const body = [
    greeting,
    '',
    'I was reading ' + (input.sourceTitle ? input.sourceTitle : 'your public pages') + ' and noticed: ' + evidence + ' (' + input.sourceUrl + ').',
    '',
    'That usually means the team is scaling the process behind it, and ' + productSentence,
    '',
    cta,
    '',
    'Best,',
    '[Your name]',
  ].join('\n');

  return {
    subject: signalSubjectLine(input.signalType, input.companyName),
    body,
    angle: input.signalInterpretation,
  };
}

/**
 * Personalized email generation (Part 2, section 20).
 *
 * MiniMax does the writing when a key is configured. Without a key a clearly
 * labelled deterministic draft is produced from the same evidence, so the
 * approval flow still works and nothing is ever presented as AI written.
 */
export async function generateDraft(options: {
  contactId: string;
  icpId?: string | null;
  productProfileId?: string | null;
  signalId?: string | null;
  regenerate?: boolean;
}): Promise<GeneratedDraft> {
  const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, options.contactId)).get();
  if (!contact) throw new Error('Contact not found: ' + options.contactId);
  if (!contact.companyId) throw new Error('Contact is not linked to a company');
  const companyRow = db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get();
  if (!companyRow) throw new Error('Company not found');

  const icp = options.icpId ? getIcp(options.icpId) : undefined;
  const product = options.productProfileId ? getProduct(options.productProfileId) : getActiveProduct();
  const report = latestReportForContact(contact.id);
  const signals = listSignalsForContact(contact.id);

  // Prefer the signals of the latest research report: a re-run supersedes
  // the previous evidence, and a signal from an older report can describe
  // facts that have since changed.
  const currentSignals = report ? signals.filter((item) => item.reportId === report.id) : [];
  const ranked = currentSignals.length ? currentSignals : signals;

  let signal = ranked[0];
  if (options.signalId) {
    const requested = signals.find((item) => item.id === options.signalId);
    if (requested) signal = requested;
  }
  if (!signal) {
    throw new Error('No buying signal available for this contact. Run the research agent first.');
  }

  const storedUrls = report
    ? db.select().from(schema.researchSources).where(eq(schema.researchSources.reportId, report.id)).all().map((row) => row.url)
    : [];

  let subject = '';
  let body = '';
  let angle = signal.interpretation ?? '';
  let evidence: string[] = signal.evidence ? [signal.evidence] : [];
  let sourceUrls: string[] = signal.sourceUrl ? [signal.sourceUrl] : [];
  let confidence = signal.confidence;
  let generator: 'minimax' | 'deterministic' = 'deterministic';
  let aiStatus = 'no_model';
  let model: string | null = null;

  if (isMinimaxAvailable()) {
    const prompt = [
      'Company profile:',
      JSON.stringify(
        {
          name: companyRow.name,
          domain: companyRow.domain,
          industry: companyRow.industry,
          description: companyRow.description,
          employees: companyRow.employeeCount,
          country: companyRow.country,
          technologies: companyRow.technologies,
        },
        null,
        2,
      ),
      '',
      'Contact profile:',
      JSON.stringify(
        { full_name: contact.fullName, title: contact.jobTitle, location: contact.location },
        null,
        2,
      ),
      '',
      'ICP qualification report:',
      JSON.stringify(
        icp
          ? {
              name: icp.name,
              score: report ? null : null,
              industry: icp.industry,
              target_job_titles: icp.targetJobTitles,
              excluded_industries: icp.excludedIndustries,
            }
          : { note: 'no ICP linked' },
        null,
        2,
      ),
      '',
      'Research report:',
      JSON.stringify(
        {
          company_summary: report?.companySummary ?? null,
          person_summary: report?.personSummary ?? null,
          outreach_angle: report?.outreachAngle ?? null,
          missing_information: report?.missingInformation ?? [],
        },
        null,
        2,
      ),
      '',
      'Buying signals:',
      JSON.stringify(
        signals.map((item) => ({
          type: item.signalType,
          title: item.title,
          description: item.description,
          evidence: item.evidence,
          source_url: item.sourceUrl,
          interpretation: item.interpretation,
          relevance: item.relevanceScore,
          confidence: item.confidence,
        })),
        null,
        2,
      ),
      '',
      'Product information:',
      JSON.stringify(
        product
          ? {
              name: product.name,
              description: product.description,
              target_customer: product.targetCustomer,
              use_cases: product.useCases,
              problems_solved: product.problemsSolved,
              key_benefits: product.keyBenefits,
              differentiators: product.differentiators,
              features: product.features,
              case_studies: product.caseStudies,
              value_proposition: product.valueProposition,
              preferred_cta: product.preferredCta,
              brand_voice: product.brandVoice,
              email_tone: product.emailTone,
            }
          : { note: 'no product profile configured' },
        null,
        2,
      ),
      '',
      'Allowed source URLs (nothing outside this list may be cited):',
      JSON.stringify(storedUrls, null, 2),
      '',
      'Write one concise cold email of roughly 70 to 120 words about the single most relevant signal.',
      'Return JSON with keys: subject, email_body, personalization_angle, supporting_evidence, source_urls, confidence, review_required.',
    ].join('\n');

    const result = await minimaxJson<RawDraft>(SYSTEM_PROMPT, prompt, { temperature: 0.4, maxTokens: 1400 });
    if (result.data && result.data.email_body) {
      const raw = result.data;
      const rawUrls = Array.isArray(raw.source_urls) ? raw.source_urls : [];
      const validated = rawUrls
        .map((url) => String(url).trim())
        .filter((url) => storedUrls.includes(url));
      subject = String(raw.subject ?? '').trim();
      body = String(raw.email_body).trim();
      angle = String(raw.personalization_angle ?? angle).trim();
      evidence = Array.isArray(raw.supporting_evidence)
        ? raw.supporting_evidence.map((item) => String(item).slice(0, 400)).slice(0, 8)
        : evidence;
      sourceUrls = validated.length ? validated : sourceUrls;
      confidence = Math.max(0, Math.min(100, Math.round(Number(raw.confidence ?? confidence))));
      generator = 'minimax';
      aiStatus = 'completed';
      model = result.model;
      if (!subject) subject = signalSubjectLine(signal.signalType, companyRow.name);
    } else {
      aiStatus = result.error === 'MINIMAX_API_KEY not configured' ? 'no_model' : 'failed';
      log.warn('minimax draft failed, falling back to the deterministic composer', { err: result.error });
    }
  }

  if (!body) {
    const composed = composeDeterministicDraft({
      contactName: contact.fullName,
      companyName: companyRow.name,
      signalType: signal.signalType,
      signalTitle: signal.title,
      signalDescription: signal.description ?? '',
      signalEvidence: signal.evidence ?? signal.title,
      signalInterpretation: signal.interpretation ?? '',
      sourceUrl: signal.sourceUrl ?? companyRow.website ?? '',
      sourceTitle: signal.sourceTitle,
      confidence: signal.confidence,
      productName: product?.name ?? null,
      valueProposition: product?.valueProposition ?? null,
      keyBenefits: product?.keyBenefits ?? [],
      preferredCta: product?.preferredCta ?? null,
      emailTone: product?.emailTone ?? null,
    });
    subject = composed.subject;
    body = composed.body;
    angle = composed.angle;
  }

  const researchAgeDays = report?.createdAt
    ? Math.floor((Date.now() - new Date(report.createdAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;
  const evidenceText = [signal.evidence ?? '', signal.description ?? '', report?.companySummary ?? ''].join(' ');

  const quality = scoreEmailQuality({
    subject,
    body,
    contactEmail: contact.email,
    contactName: contact.fullName,
    companyName: companyRow.name,
    productName: product?.name ?? null,
    productTerms: [...(product?.keyBenefits ?? []), ...(product?.useCases ?? []), product?.valueProposition ?? ''].filter(Boolean),
    evidenceText,
    evidenceUrls: sourceUrls,
    validatedUrls: storedUrls,
    researchAgeDays,
    knownSignalTitles: signals.map((item) => item.title),
  });

  const draftId = newId('drf');
  const now = new Date().toISOString();
  db.update(schema.emailDrafts).set({ isCurrent: false }).where(eq(schema.emailDrafts.contactId, contact.id)).run();
  db.insert(schema.emailDrafts)
    .values({
      id: draftId,
      contactId: contact.id,
      companyId: companyRow.id,
      icpProfileId: icp?.id ?? null,
      reportId: report?.id ?? null,
      signalId: signal.id,
      productProfileId: product?.id ?? null,
      subject,
      body,
      personalizationAngle: angle,
      supportingEvidence: evidence,
      sourceUrls,
      qualityScore: quality.score,
      qualityChecks: quality.checks.map((check) => check.label + ': ' + (check.passed ? 'pass' : 'FAIL - ' + check.detail)),
      status: quality.criticalFailures.length ? 'needs_review' : 'draft',
      generator,
      aiStatus,
      model,
      reviewRequired: quality.reviewRequired,
      wordCount: countWords(body),
      isCurrent: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  log.info('email draft generated', { contactId: contact.id, generator, quality: quality.score, aiStatus });
  return {
    id: draftId,
    contactId: contact.id,
    subject,
    body,
    personalizationAngle: angle,
    supportingEvidence: evidence,
    sourceUrls,
    confidence,
    generator,
    aiStatus,
    model,
    quality,
  };
}
