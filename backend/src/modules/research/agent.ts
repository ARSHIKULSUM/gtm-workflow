import { eq, desc, ne, and } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { env } from '../../config/env.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import { researchProviders, type ResearchSourceItem, type ResearchTarget } from '../../integrations/research/index.js';
import { detectSignals, confidenceFor, interpretationFor, priorityFor, recencyScoreFor, relevanceFor, evidenceQualityFor } from '../signals/detector.js';
import { analyzeResearch } from '../ai/analyst.js';
import { getIcp } from '../icp/icp.service.js';
import { getActiveProduct } from '../product/product.service.js';

const log = logger.child('research-agent');

export interface ResearchReportRow {
  id: string;
  companyId: string;
  contactId: string | null;
  status: string;
  sourcesCount: number;
  signalsCount: number;
}

export interface ResearchRunResult {
  reportId: string;
  status: 'completed' | 'failed';
  sources: number;
  signals: number;
  providers: string[];
  aiStatus: string;
  rejectedUrls: string[];
  error: string | null;
}

/** Highest priority signals first. */
export function listSignalsForContact(contactId: string) {
  return db
    .select()
    .from(schema.buyingSignals)
    .where(and(eq(schema.buyingSignals.contactId, contactId), ne(schema.buyingSignals.status, 'superseded')))
    .orderBy(desc(schema.buyingSignals.priorityScore), desc(schema.buyingSignals.createdAt))
    .all();
}

export function listSourcesForReport(reportId: string) {
  return db.select().from(schema.researchSources).where(eq(schema.researchSources.reportId, reportId)).all();
}

export function latestReportForContact(contactId: string) {
  return db
    .select()
    .from(schema.researchReports)
    .where(eq(schema.researchReports.contactId, contactId))
    .orderBy(desc(schema.researchReports.createdAt))
    .get();
}

/**
 * Research agent (Part 2, section 15).
 *
 * Runs company level and person level research over public sources, stores
 * every source with its URL, detects buying signals from that evidence and
 * asks MiniMax to interpret it. When MiniMax is not configured the report is
 * still produced from the retrieved evidence and the ai_status says so.
 */
export async function researchContact(options: {
  contactId: string;
  icpId?: string | null;
  force?: boolean;
}): Promise<ResearchRunResult> {
  const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, options.contactId)).get();
  if (!contact) throw new Error('Contact not found: ' + options.contactId);
  if (!contact.companyId) throw new Error('Contact is not linked to a company');
  const company = db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get();
  if (!company) throw new Error('Company not found: ' + contact.companyId);

  const icp = options.icpId ? getIcp(options.icpId) : undefined;
  const qualification = db
    .select()
    .from(schema.qualificationScores)
    .where(eq(schema.qualificationScores.contactId, contact.id))
    .orderBy(desc(schema.qualificationScores.createdAt))
    .get();

  // Research runs on qualified leads only (section 15).
  if (!options.force && qualification && qualification.category !== 'qualified') {
    throw new Error(
      'Contact is not qualified (' +
        qualification.category +
        ', score ' +
        qualification.score +
        '). Research runs on qualified leads only - pass force to override.',
    );
  }

  const reportId = newId('rpt');
  const startedAt = new Date().toISOString();
  db.insert(schema.researchReports)
    .values({
      id: reportId,
      companyId: company.id,
      contactId: contact.id,
      icpProfileId: icp?.id ?? qualification?.icpProfileId ?? null,
      status: 'running',
      startedAt,
      createdAt: startedAt,
      providers: [],
    })
    .run();

  // A new run supersedes the unreviewed signals of the previous one, so the
  // same evidence is not counted twice. Signals a human already reviewed are
  // kept, because a decision must never be silently discarded.
  db.update(schema.buyingSignals)
    .set({ status: 'superseded' })
    .where(and(eq(schema.buyingSignals.contactId, contact.id), ne(schema.buyingSignals.reportId, reportId), eq(schema.buyingSignals.status, 'new')))
    .run();

  try {
    const target: ResearchTarget = {
      companyName: company.name,
      industry: company.industry,
      domain: company.domain,
      website: company.website,
      contactName: contact.fullName,
      contactTitle: contact.jobTitle,
      contactLocation: contact.location,
      // Where the company is, which is not the same as where the contact is.
      companyLocation: company.headquarters ?? company.city ?? company.country ?? null,
      // The careers page, when the careers sweep already read and stored it.
      careersUrl: company.careersUrl ?? null,
    };

    const maxItems = env.RESEARCH_MAX_ITEMS;
    const maxPages = env.RESEARCH_MAX_PAGES;
    const items: ResearchSourceItem[] = [];
    const providersUsed: string[] = [];

    for (const provider of researchProviders()) {
      if (!provider.configured) continue;
      if (items.length >= maxItems) break;
      try {
        const found = await provider.collect(target, { maxItems, maxPages, includePerson: true });
        for (const item of found) {
          if (items.length >= maxItems) break;
          if (items.some((existing) => existing.url === item.url)) continue;
          items.push(item);
        }
        if (found.length) providersUsed.push(provider.name);
      } catch (err) {
        log.warn('research provider failed', { provider: provider.name, err: String(err) });
      }
    }

    for (const item of items) {
      db.insert(schema.researchSources)
        .values({
          id: newId('src'),
          reportId,
          companyId: company.id,
          contactId: contact.id,
          provider: item.provider,
          sourceType: item.sourceType,
          title: item.title,
          url: item.url,
          publishedAt: item.publishedAt,
          snippet: item.snippet,
          relevance: item.relevance,
          isPersonLevel: item.isPersonLevel,
          retrievedAt: new Date().toISOString(),
        })
        .run();
    }

    const context = {
      targetDepartments: icp?.departments ?? [],
      targetTitles: icp?.targetJobTitles ?? [],
      targetTechnologies: icp?.technologies ?? [],
      detectedTechnologies: company.technologies ?? [],
    };
    const candidates = detectSignals(items, context);

    const sourceByUrl = new Map(items.map((item) => [item.url, item]));
    let signalsCreated = 0;
    for (const candidate of candidates) {
      const source = sourceByUrl.get(candidate.sourceUrl);
      const relevance = relevanceFor(candidate, context);
      const recency = recencyScoreFor(candidate.publishedAt);
      const evidenceQuality = source ? evidenceQualityFor(source) : 50;
      const confidence = confidenceFor(relevance, recency, evidenceQuality);
      const priority = priorityFor(relevance, recency, evidenceQuality);
      db.insert(schema.buyingSignals)
        .values({
          id: newId('sig'),
          companyId: company.id,
          contactId: contact.id,
          reportId,
          signalType: candidate.signalType,
          title: candidate.title,
          description: candidate.description,
          evidence: candidate.evidence,
          sourceUrl: candidate.sourceUrl,
          sourceTitle: source?.pageTitle ?? candidate.sourceTitle,
          publishedAt: candidate.publishedAt,
          discoveredAt: new Date().toISOString(),
          interpretation: interpretationFor(candidate),
          relevanceScore: relevance,
          recencyScore: recency,
          evidenceQuality,
          confidence,
          priorityScore: priority,
          status: 'new',
          aiStatus: 'not_requested',
          createdAt: new Date().toISOString(),
        })
        .run();
      signalsCreated += 1;
    }

    const product = getActiveProduct();
    const analysis = await analyzeResearch({
      companyName: company.name,
      companyDomain: company.domain,
      companyIndustry: company.industry,
      companyDescription: company.description,
      contactName: contact.fullName,
      contactTitle: contact.jobTitle,
      icpName: icp?.name ?? null,
      productName: product?.name ?? null,
      productDescription: product?.description ?? null,
      valueProposition: product?.valueProposition ?? null,
      sources: items.map((item) => ({
        title: item.title,
        url: item.url,
        publishedAt: item.publishedAt,
        snippet: item.snippet,
      })),
      deterministicSignals: candidates.map((candidate) => ({
        type: candidate.signalType,
        title: candidate.title,
        evidence: candidate.evidence,
        sourceUrl: candidate.sourceUrl,
      })),
    });

    // Enrich the deterministic signals with the model interpretation when the
    // model referenced the same source.
    if (analysis.aiStatus === 'completed') {
      const signals = listSignalsForContact(contact.id);
      for (const aiSignal of analysis.buyingSignals) {
        const match = signals.find((signal) => signal.sourceUrl === aiSignal.sourceUrl);
        if (!match) continue;
        db.update(schema.buyingSignals)
          .set({
            interpretation: aiSignal.interpretation || match.interpretation,
            relevanceScore: Math.max(match.relevanceScore, aiSignal.relevance),
            confidence: Math.max(match.confidence, aiSignal.confidence),
            aiStatus: 'completed',
          })
          .where(eq(schema.buyingSignals.id, match.id))
          .run();
      }
    }

    const completedAt = new Date().toISOString();
    db.update(schema.researchReports)
      .set({
        status: 'completed',
        companySummary: analysis.companySummary,
        personSummary: analysis.personSummary,
        outreachAngle: analysis.outreachAngle,
        missingInformation: analysis.missingInformation,
        sourcesCount: items.length,
        signalsCount: signalsCreated,
        aiStatus: analysis.aiStatus,
        aiModel: analysis.model,
        promptTokens: analysis.promptTokens,
        completionTokens: analysis.completionTokens,
        providers: providersUsed,
        completedAt,
      })
      .where(eq(schema.researchReports.id, reportId))
      .run();

    log.info('research finished', { contactId: contact.id, sources: items.length, signals: signalsCreated, aiStatus: analysis.aiStatus });
    return {
      reportId,
      status: 'completed',
      sources: items.length,
      signals: signalsCreated,
      providers: providersUsed,
      aiStatus: analysis.aiStatus,
      rejectedUrls: analysis.rejectedUrls,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    db.update(schema.researchReports)
      .set({ status: 'failed', error: message.slice(0, 1000), completedAt: new Date().toISOString() })
      .where(eq(schema.researchReports.id, reportId))
      .run();
    throw err;
  }
}
