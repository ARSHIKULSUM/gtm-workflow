import { eq } from 'drizzle-orm';
import { db, schema } from '../database/client.js';
import { logger } from '../utils/logger.js';
import { discoverCompanies } from '../modules/discovery/company-discovery.js';
import { discoverPeople } from '../modules/discovery/people-discovery.js';
import { enrichCompany, enrichContact } from '../modules/enrichment/enrichment.js';
import { qualifyContact } from '../modules/qualification/qualification.js';
import { researchContact } from '../modules/research/agent.js';
import { generateDraft } from '../modules/outreach/generator.js';
import { enqueueJob, type JobPayload, type JobType } from './queue.js';

const log = logger.child('workflows');

export interface WorkflowResult {
  summary: string;
  details: Record<string, unknown>;
  followUps: { type: JobType; payload: JobPayload; count: number }[];
  status: 'completed' | 'partially_completed' | 'requires_review';
}

/** Workflow A - lead discovery. */
export async function workflowDiscovery(payload: JobPayload): Promise<WorkflowResult> {
  if (!payload.icpId) throw new Error('icpId is required for company discovery');
  const report = await discoverCompanies({
    icpId: payload.icpId,
    count: payload.count ?? 20,
    providers: Array.isArray(payload.providers) ? (payload.providers as string[]) : undefined,
  });
  const followUps = report.companyIds.map((companyId) => ({
    type: 'PIPELINE_COMPANY' as JobType,
    payload: { companyId, icpId: payload.icpId },
    count: 1,
  }));
  return {
    summary: 'Discovered ' + report.created + ' new and matched ' + report.matched + ' existing companies',
    details: report as unknown as Record<string, unknown>,
    followUps,
    status: report.created === 0 && report.matched === 0 ? 'requires_review' : 'completed',
  };
}

/** Workflow A2 - people discovery for one company. */
export async function workflowPeopleDiscovery(payload: JobPayload, deadlineAt?: number): Promise<WorkflowResult> {
  if (!payload.companyId) throw new Error('companyId is required for people discovery');
  const report = await discoverPeople({
    companyId: payload.companyId,
    icpId: payload.icpId,
    providers: Array.isArray(payload.providers) ? (payload.providers as string[]) : undefined,
    deadlineAt,
  });
  const followUps = report.contactIds.map((contactId) => ({
    type: 'ENRICH_CONTACT' as JobType,
    payload: { contactId, companyId: payload.companyId, icpId: payload.icpId },
    count: 1,
  }));
  return {
    summary: 'Discovered ' + report.candidates + ' people, created ' + report.created + ' contacts',
    details: report as unknown as Record<string, unknown>,
    followUps,
    status: report.candidates === 0 ? 'requires_review' : 'completed',
  };
}

/** Workflow B - enrichment of one company plus its decision makers. */
export async function workflowEnrichCompany(
  payload: JobPayload,
  deadlineAt?: number,
): Promise<WorkflowResult> {
  if (!payload.companyId) throw new Error('companyId is required');
  const report = await enrichCompany(payload.companyId, { deadlineAt, icpId: payload.icpId ?? null });
  const contacts = db
    .select()
    .from(schema.contacts)
    .where(eq(schema.contacts.companyId, payload.companyId))
    .all();
  const followUps = [
    { type: 'DISCOVER_PEOPLE' as JobType, payload: { companyId: payload.companyId, icpId: payload.icpId }, count: 1 },
    ...contacts.map((contact) => ({
      type: 'ENRICH_CONTACT' as JobType,
      payload: { contactId: contact.id, companyId: payload.companyId, icpId: payload.icpId },
      count: 1,
    })),
  ];
  return {
    summary: 'Enriched ' + report.fieldsEnriched.length + ' company fields (' + report.fieldsStillMissing.length + ' still missing)',
    details: report as unknown as Record<string, unknown>,
    followUps,
    status: report.fieldsStillMissing.length === 0 ? 'completed' : 'partially_completed',
  };
}

/** Workflow B2 - enrichment of one contact. */
export async function workflowEnrichContact(payload: JobPayload): Promise<WorkflowResult> {
  if (!payload.contactId) throw new Error('contactId is required');
  const report = await enrichContact(payload.contactId);
  const followUps = payload.icpId
    ? [{ type: 'QUALIFY_CONTACT' as JobType, payload: { contactId: payload.contactId, icpId: payload.icpId }, count: 1 }]
    : [];
  return {
    summary: 'Enriched contact with ' + report.fieldsEnriched.length + ' new fields',
    details: report as unknown as Record<string, unknown>,
    followUps,
    status: report.fieldsEnriched.length > 0 ? 'completed' : 'partially_completed',
  };
}

/** Workflow D - research a qualified lead (Part 2). */
export async function workflowResearch(payload: JobPayload): Promise<WorkflowResult> {
  if (!payload.contactId) throw new Error('contactId is required');
  const result = await researchContact({
    contactId: payload.contactId,
    icpId: payload.icpId ?? null,
    force: payload.force === true,
  });
  // The detected signals change the ICP score, so the contact is re-scored.
  // A failure here must not lose the research report, so it is caught.
  let requalified: { score: number; category: string } | null = null;
  if (payload.icpId && result.status === 'completed') {
    try {
      const qualification = await qualifyContact(payload.contactId, payload.icpId);
      requalified = { score: qualification.score, category: qualification.category };
    } catch (error) {
      log.warn('could not re-score the contact after research', {
        contactId: payload.contactId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const followUps =
    result.status === 'completed' && result.signals > 0
      ? [{ type: 'GENERATE_OUTREACH' as JobType, payload: { contactId: payload.contactId, icpId: payload.icpId }, count: 1 }]
      : [];
  return {
    summary:
      'Researched the lead with ' +
      result.providers.join(', ') +
      ' - ' +
      result.sources +
      ' sources, ' +
      result.signals +
      ' buying signals (ai: ' +
      result.aiStatus +
      ')' +
      (requalified ? ', ICP score now ' + requalified.score + ' (' + requalified.category + ')' : ''),
    details: { ...(result as unknown as Record<string, unknown>), requalified },
    followUps,
    status: result.status === 'completed' ? 'completed' : 'requires_review',
  };
}

/** Workflow E - personalized outreach draft (Part 2). */
export async function workflowPersonalization(payload: JobPayload): Promise<WorkflowResult> {
  if (!payload.contactId) throw new Error('contactId is required');
  const draft = await generateDraft({
    contactId: payload.contactId,
    icpId: payload.icpId ?? null,
    productProfileId: (payload.productProfileId as string | undefined) ?? null,
    signalId: (payload.signalId as string | undefined) ?? null,
  });
  return {
    summary:
      'Draft generated (' +
      draft.generator +
      ', quality ' +
      draft.quality.score +
      '/100) - a human has to approve it before it can be sent',
    details: {
      draftId: draft.id,
      subject: draft.subject,
      generator: draft.generator,
      aiStatus: draft.aiStatus,
      qualityScore: draft.quality.score,
      criticalFailures: draft.quality.criticalFailures,
      sourceUrls: draft.sourceUrls,
    },
    followUps: [],
    status: draft.quality.criticalFailures.length ? 'requires_review' : 'completed',
  };
}

/** Workflow C - qualification against the ICP. */
export async function workflowQualify(payload: JobPayload): Promise<WorkflowResult> {
  if (!payload.contactId || !payload.icpId) throw new Error('contactId and icpId are required');
  const result = await qualifyContact(payload.contactId, payload.icpId);
  const followUps =
    result.category === 'qualified'
      ? [{ type: 'RESEARCH_LEAD' as JobType, payload: { contactId: payload.contactId, icpId: payload.icpId }, count: 1 }]
      : [];
  return {
    summary: 'Scored ' + result.score + '/100 (' + result.category + ')',
    details: result as unknown as Record<string, unknown>,
    followUps,
    status: result.category === 'pending' ? 'requires_review' : 'completed',
  };
}

/** Workflow A+B+C chained for a single company. */
export async function workflowPipeline(payload: JobPayload, deadlineAt?: number): Promise<WorkflowResult> {
  if (!payload.companyId) throw new Error('companyId is required');
  const enrich = await workflowEnrichCompany(payload, deadlineAt);
  const details: Record<string, unknown> = { enrichment: enrich.details };
  const people = await workflowPeopleDiscovery(payload, deadlineAt);
  details.people = people.details;
  const contacts = db
    .select()
    .from(schema.contacts)
    .where(eq(schema.contacts.companyId, payload.companyId))
    .all();
  const qualifications: Record<string, unknown>[] = [];
  for (const contact of contacts) {
    if (!payload.icpId) continue;
    try {
      const result = await qualifyContact(contact.id, payload.icpId);
      qualifications.push({ contactId: contact.id, score: result.score, category: result.category });
    } catch (err) {
      log.warn('qualification failed during pipeline', { contactId: contact.id, err: String(err) });
    }
  }
  details.qualifications = qualifications;
  return {
    summary: 'Pipeline finished for company with ' + contacts.length + ' contacts',
    details,
    followUps: [],
    status: 'completed',
  };
}
