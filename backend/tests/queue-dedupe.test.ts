import { describe, expect, it, beforeAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { runMigrations } from '../src/database/migrate.js';

let enqueueJob: typeof import('../src/workers/queue.js').enqueueJob;
let dedupeQueuedJobs: typeof import('../src/workers/queue.js').dedupeQueuedJobs;
let completeJob: typeof import('../src/workers/queue.js').completeJob;
let countQueuedJobs: typeof import('../src/workers/queue.js').countQueuedJobs;
let db: typeof import('../src/database/client.js').db;
let schema: typeof import('../src/database/client.js').schema;

beforeAll(async () => {
  runMigrations();
  ({ enqueueJob, dedupeQueuedJobs, completeJob, countQueuedJobs } = await import('../src/workers/queue.js'));
  ({ db, schema } = await import('../src/database/client.js'));
});

function pipelineJobs(): typeof schema.workflowJobs.$inferSelect[] {
  return db
    .select()
    .from(schema.workflowJobs)
    .where(eq(schema.workflowJobs.type, 'PIPELINE_COMPANY'))
    .all();
}

function clearJobs(): void {
  db.delete(schema.workflowJobs).run();
}

describe('the queue holds the work once', () => {
  it('does not enqueue the same company twice', () => {
    clearJobs();
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    expect(pipelineJobs().length).toBe(1);
  });

  it('still enqueues a different company', () => {
    clearJobs();
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_b' }, { entityType: 'company', entityId: 'cmp_b' });
    expect(pipelineJobs().length).toBe(2);
  });

  it('allows the work again once the job is finished', () => {
    clearJobs();
    const first = enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    completeJob(first.id, { summary: 'done' });
    const second = enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    expect(second.id).not.toBe(first.id);
    expect(pipelineJobs().length).toBe(2);
  });

  it('keeps a different kind of work for the same company', () => {
    clearJobs();
    enqueueJob('PIPELINE_COMPANY', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    enqueueJob('DISCOVER_PEOPLE', { companyId: 'cmp_a' }, { entityType: 'company', entityId: 'cmp_a' });
    expect(pipelineJobs().length).toBe(1);
    expect(countQueuedJobs()).toBe(2);
  });

  it('drops the repeats that are already waiting', () => {
    clearJobs();
    const now = new Date().toISOString();
    const row = (id: string, companyId: string) => ({
      id,
      type: 'PIPELINE_COMPANY',
      status: 'pending',
      priority: 2,
      payload: { companyId },
      maxAttempts: 3,
      scheduledAt: now,
      createdAt: now,
      entityType: 'company',
      entityId: companyId,
    });
    db.insert(schema.workflowJobs)
      .values([
        row('job_1', 'cmp_a'),
        row('job_2', 'cmp_a'),
        row('job_3', 'cmp_a'),
        row('job_4', 'cmp_b'),
      ])
      .run();
    const result = dedupeQueuedJobs();
    expect(result.removed).toBe(2);
    expect(result.kept).toBe(2);
    expect(pipelineJobs().length).toBe(2);
  });
});
