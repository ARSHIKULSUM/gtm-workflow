import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { claimNextJob, completeJob, enqueueJob, failJob, type JobPayload, type JobType } from './queue.js';
import { findStaleEntities } from '../modules/verification/staleness.js';
import {
  workflowDiscovery,
  workflowEnrichCompany,
  workflowEnrichContact,
  workflowPeopleDiscovery,
  workflowPipeline,
  workflowQualify,
  workflowResearch,
  workflowPersonalization,
} from './workflows.js';

const log = logger.child('worker');

export async function runJob(type: JobType, payload: JobPayload, deadlineAt?: number): Promise<{
  summary: string;
  details: Record<string, unknown>;
  followUps: { type: JobType; payload: JobPayload; count: number }[];
  status: 'completed' | 'partially_completed' | 'requires_review';
}> {
  switch (type) {
    case 'DISCOVER_COMPANIES':
      return workflowDiscovery(payload);
    case 'DISCOVER_PEOPLE':
      return workflowPeopleDiscovery(payload, deadlineAt);
    case 'ENRICH_COMPANY':
      return workflowEnrichCompany(payload, deadlineAt);
    case 'ENRICH_CONTACT':
      return workflowEnrichContact(payload);
    case 'QUALIFY_CONTACT':
      return workflowQualify(payload);
    case 'PIPELINE_COMPANY':
      return workflowPipeline(payload, deadlineAt);
    case 'RESEARCH_LEAD':
      return workflowResearch(payload);
    case 'GENERATE_OUTREACH':
      return workflowPersonalization(payload);
    default:
      throw new Error('Unknown job type: ' + type);
  }
}

let running = false;
let timer: NodeJS.Timeout | null = null;
let pollCount = 0;

/**
 * Periodically schedule a re-check for records whose evidence is no longer fresh,
 * so old data is refreshed instead of being trusted forever.
 */
export function scheduleStaleRecheck(): number {
  const stale = findStaleEntities();
  for (const item of stale) {
    if (item.entityType === 'company') {
      enqueueJob('ENRICH_COMPANY', { companyId: item.entityId }, { priority: 7, entityType: 'company', entityId: item.entityId });
    } else {
      enqueueJob('ENRICH_CONTACT', { contactId: item.entityId }, { priority: 7, entityType: 'contact', entityId: item.entityId });
    }
  }
  return stale.length;
}

/**
 * The result of a job is kept small.
 *
 * The whole database is uploaded to the hosted store on every write, and the
 * result of a job can hold the whole report of an enrichment. The dashboard
 * only shows the summary, so the details are kept when they are small and
 * dropped when they are not.
 */
function compactResult(result: { summary: string; details: Record<string, unknown>; status: string }): Record<string, unknown> {
  let bytes = 0;
  try {
    bytes = JSON.stringify(result.details ?? {}).length;
  } catch {
    bytes = 0;
  }
  if (bytes <= 8_000) return result as unknown as Record<string, unknown>;
  return {
    summary: result.summary,
    status: result.status,
    details: { note: 'the details were dropped because they were too large to keep', bytes },
  };
}

export async function tick(deadlineAt?: number): Promise<void> {
  if (running) return;
  running = true;
  pollCount += 1;
  try {
    // Every 100 polls (about five minutes at the default interval) stale records are queued for a re-check.
    if (pollCount % 100 === 0) {
      try {
        const stale = scheduleStaleRecheck();
        if (stale > 0) log.info('stale records queued for re-check', { stale });
      } catch (err) {
        log.warn('stale re-check failed', { err: String(err) });
      }
    }
    // The jobs are claimed first and run together. Each one works on another
    // company, so another host, and the crawl of one does not have to wait for
    // the crawl of the other to finish.
    const claimed: NonNullable<ReturnType<typeof claimNextJob>>[] = [];
    for (let i = 0; i < env.WORKER_CONCURRENCY; i += 1) {
      // A job is only claimed when there is time left for it.
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
      const job = claimNextJob();
      if (!job) break;
      claimed.push(job);
    }
    await Promise.all(
      claimed.map(async (job) => {
        // A job never runs past the end of the run, and it has its own budget
        // so that one slow company cannot eat the whole run.
        const jobDeadline = Math.min(
          deadlineAt ?? Date.now() + env.ENRICHMENT_JOB_BUDGET_MS,
          Date.now() + env.ENRICHMENT_JOB_BUDGET_MS,
        );
        try {
          const result = await runJob(job.type as JobType, (job.payload ?? {}) as JobPayload, jobDeadline);
          completeJob(job.id, compactResult(result), result.status);
          log.info('job completed', { id: job.id, type: job.type, status: result.status });
        } catch (err) {
          failJob(job.id, err);
        }
      }),
    );
  } finally {
    running = false;
  }
}

export function startWorker(): void {
  if (timer) return;
  timer = setInterval(() => {
    void tick();
  }, env.WORKER_POLL_MS);
  timer.unref?.();
  log.info('background worker started', { pollMs: env.WORKER_POLL_MS, concurrency: env.WORKER_CONCURRENCY });
}

export function stopWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
