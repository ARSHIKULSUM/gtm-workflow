import { eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { logger } from '../../utils/logger.js';
import {
  confidenceFor,
  evidenceQualityFor,
  hiringCandidate,
  interpretationFor,
  priorityFor,
  recencyScoreFor,
  relevanceFor,
} from './detector.js';
import type { HiringJob } from './detector.js';

const log = logger.child('hiring');

export interface HiringSignalContext {
  departments?: string[] | null;
  targetJobTitles?: string[] | null;
  technologies?: string[] | null;
}

/**
 * Record the hiring signal of a company.
 *
 * One signal is kept per posting that produced it, so a reviewer can open the
 * job. A posting that was already stored for the company is not counted twice.
 * A signal that a human has looked at is never rewritten.
 *
 * Returns true when a signal was written.
 */
export function recordHiringSignal(
  companyId: string,
  companyName: string,
  jobs: HiringJob[],
  icp: HiringSignalContext,
  source: string,
): boolean {
  const usable = jobs.filter((job) => job.title && job.url);
  if (!usable.length) return false;

  const candidate = hiringCandidate(usable, 1);
  if (!candidate) return false;

  const known = db
    .select()
    .from(schema.buyingSignals)
    .where(eq(schema.buyingSignals.companyId, companyId))
    .all()
    .find((row) => row.sourceUrl === usable[0]?.url && row.status !== 'superseded');
  if (known) {
    // The wording of a signal is derived from the postings, so a run that
    // knows more about the company rewrites it.
    if (known.status !== 'new') return false;
    db.update(schema.buyingSignals)
      .set({
        title: candidate.title,
        description: candidate.description,
        evidence: candidate.evidence,
        publishedAt: candidate.publishedAt,
        interpretation: interpretationFor(candidate),
      })
      .where(eq(schema.buyingSignals.id, known.id))
      .run();
    return true;
  }

  const context = {
    targetDepartments: icp.departments ?? [],
    targetTitles: icp.targetJobTitles ?? [],
    targetTechnologies: icp.technologies ?? [],
    detectedTechnologies: [] as string[],
  };
  const relevance = relevanceFor(candidate, context);
  const recency = recencyScoreFor(candidate.publishedAt);
  const evidenceQuality = evidenceQualityFor({
    provider: source,
    sourceType: 'job',
    title: candidate.sourceTitle,
    url: candidate.sourceUrl,
    publishedAt: candidate.publishedAt,
    snippet: candidate.evidence,
    relevance: 0.7,
    isPersonLevel: false,
  });
  const now = new Date().toISOString();
  db.insert(schema.buyingSignals)
    .values({
      id: newId('sig'),
      companyId,
      contactId: null,
      reportId: null,
      signalType: candidate.signalType,
      title: candidate.title,
      description: candidate.description,
      evidence: candidate.evidence,
      sourceUrl: candidate.sourceUrl,
      sourceTitle: candidate.sourceTitle,
      publishedAt: candidate.publishedAt,
      discoveredAt: now,
      interpretation: interpretationFor(candidate),
      relevanceScore: relevance,
      recencyScore: recency,
      evidenceQuality,
      confidence: confidenceFor(relevance, recency, evidenceQuality),
      priorityScore: priorityFor(relevance, recency, evidenceQuality),
      status: 'new',
      aiStatus: 'not_requested',
      createdAt: now,
    })
    .run();
  log.info('hiring signal recorded', { companyId: companyId, company: companyName, roles: usable.length, source: source });
  return true;
}
