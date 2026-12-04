import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../database/client.js';
import { newId } from '../utils/ids.js';
import { logger } from '../utils/logger.js';
import { toErrorMessage } from '../utils/errors.js';

const log = logger.child('queue');

export type JobType =
  | 'DISCOVER_COMPANIES'
  | 'DISCOVER_PEOPLE'
  | 'ENRICH_COMPANY'
  | 'ENRICH_CONTACT'
  | 'QUALIFY_CONTACT'
  | 'PIPELINE_COMPANY'
  | 'RESEARCH_LEAD'
  | 'GENERATE_OUTREACH';

export type JobStatus = 'pending' | 'processing' | 'completed' | 'partially_completed' | 'failed' | 'requires_review';

export interface JobPayload {
  icpId?: string;
  companyId?: string;
  contactId?: string;
  count?: number;
  [key: string]: unknown;
}

export function enqueueJob(type: JobType, payload: JobPayload, options: { priority?: number; entityType?: string; entityId?: string; maxAttempts?: number } = {}): typeof schema.workflowJobs.$inferSelect {
  const id = newId('job');
  const now = new Date().toISOString();
  db.insert(schema.workflowJobs)
    .values({
      id,
      type,
      status: 'pending',
      priority: options.priority ?? 5,
      payload,
      maxAttempts: options.maxAttempts ?? 3,
      scheduledAt: now,
      createdAt: now,
      icpProfileId: payload.icpId ?? null,
      entityType: options.entityType ?? null,
      entityId: options.entityId ?? null,
    })
    .run();
  log.info('job enqueued', { id, type });
  return db.select().from(schema.workflowJobs).where(eq(schema.workflowJobs.id, id)).get() as typeof schema.workflowJobs.$inferSelect;
}

export function claimNextJob(): typeof schema.workflowJobs.$inferSelect | null {
  const job = db
    .select()
    .from(schema.workflowJobs)
    .where(inArray(schema.workflowJobs.status, ['pending', 'failed']))
    .orderBy(asc(schema.workflowJobs.priority), asc(schema.workflowJobs.scheduledAt))
    .get();
  if (!job) return null;
  if (job.status === 'failed' && job.attempts >= job.maxAttempts) return null;
  const res = db
    .update(schema.workflowJobs)
    .set({
      status: 'processing',
      startedAt: new Date().toISOString(),
      attempts: job.attempts + 1,
      error: null,
    })
    .where(and(eq(schema.workflowJobs.id, job.id), eq(schema.workflowJobs.status, job.status)))
    .run();
  if (res.changes !== 1) return null;
  return db.select().from(schema.workflowJobs).where(eq(schema.workflowJobs.id, job.id)).get() as typeof schema.workflowJobs.$inferSelect;
}

export function completeJob(id: string, result: Record<string, unknown>, status: JobStatus = 'completed'): void {
  db.update(schema.workflowJobs)
    .set({ status, result: result as never, completedAt: new Date().toISOString() })
    .where(eq(schema.workflowJobs.id, id))
    .run();
}

export function failJob(id: string, error: unknown): void {
  const job = db.select().from(schema.workflowJobs).where(eq(schema.workflowJobs.id, id)).get();
  const exhausted = job ? job.attempts >= job.maxAttempts : true;
  db.update(schema.workflowJobs)
    .set({
      status: exhausted ? 'failed' : 'pending',
      error: toErrorMessage(error),
      completedAt: exhausted ? new Date().toISOString() : null,
      scheduledAt: exhausted ? undefined : new Date(Date.now() + 30_000).toISOString(),
    })
    .where(eq(schema.workflowJobs.id, id))
    .run();
  log.warn('job failed', { id, error: toErrorMessage(error), exhausted });
}

export function retryJob(id: string): boolean {
  const res = db
    .update(schema.workflowJobs)
    .set({ status: 'pending', error: null, attempts: 0, scheduledAt: new Date().toISOString(), completedAt: null })
    .where(eq(schema.workflowJobs.id, id))
    .run();
  return res.changes > 0;
}

/** How many jobs are waiting to be run. */
export function countQueuedJobs(): number {
  return db
    .select()
    .from(schema.workflowJobs)
    .where(inArray(schema.workflowJobs.status, ['pending', 'processing']))
    .all().length;
}

export function listJobs(limit = 50): typeof schema.workflowJobs.$inferSelect[] {
  return db.select().from(schema.workflowJobs).orderBy(desc(schema.workflowJobs.createdAt)).limit(limit).all();
}
