import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema, trimHistory } from '../src/database/client.js';

beforeAll(() => {
  runMigrations();
});

describe('trimming the history before a snapshot', () => {
  it('drops the oldest provider usage and keeps the newest', () => {
    db.insert(schema.providerUsage)
      .values({ id: 'usage_trim_old', provider: 'test', operation: 'test', createdAt: '2020-01-01T00:00:00.000Z' })
      .run();
    db.insert(schema.providerUsage)
      .values({ id: 'usage_trim_new', provider: 'test', operation: 'test', createdAt: '2026-01-01T00:00:00.000Z' })
      .run();

    trimHistory({ usageRows: 1, cacheBytes: 1_000_000 });

    expect(db.select().from(schema.providerUsage).where(eq(schema.providerUsage.id, 'usage_trim_old')).get()).toBeUndefined();
    expect(db.select().from(schema.providerUsage).where(eq(schema.providerUsage.id, 'usage_trim_new')).get()).toBeDefined();
  });

  it('keeps the cache inside its byte budget', () => {
    db.insert(schema.httpCache)
      .values({
        id: 'cache_trim_old',
        cacheKey: 'trim-old',
        url: 'https://example.com/trim-old',
        status: 200,
        contentType: 'text/html',
        body: 'x'.repeat(50_000),
        fetchedAt: '2020-01-01T00:00:00.000Z',
        expiresAt: '2099-01-01T00:00:00.000Z',
      })
      .run();
    db.insert(schema.httpCache)
      .values({
        id: 'cache_trim_new',
        cacheKey: 'trim-new',
        url: 'https://example.com/trim-new',
        status: 200,
        contentType: 'text/html',
        body: 'y'.repeat(50_000),
        fetchedAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2099-01-01T00:00:00.000Z',
      })
      .run();

    trimHistory({ usageRows: 1000, cacheBytes: 60_000 });

    expect(db.select().from(schema.httpCache).where(eq(schema.httpCache.id, 'cache_trim_old')).get()).toBeUndefined();
    expect(db.select().from(schema.httpCache).where(eq(schema.httpCache.id, 'cache_trim_new')).get()).toBeDefined();
  });
});
