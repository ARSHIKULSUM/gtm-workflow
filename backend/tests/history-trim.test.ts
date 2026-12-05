import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema, sqlite, trimCopy } from '../src/database/client.js';

beforeAll(() => {
  runMigrations();
});

async function copyOfTheDatabase(): Promise<string> {
  const target = path.join(os.tmpdir(), 'opengtm-copy-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.db');
  await sqlite.backup(target);
  return target;
}

function rowsIn(file: string, table: string): number {
  const copy = new Database(file, { readonly: true });
  try {
    const row = copy.prepare('SELECT COUNT(*) AS count FROM ' + table).get() as { count: number };
    return row.count;
  } finally {
    copy.close();
  }
}

describe('trimming the history before a snapshot', () => {
  it('keeps the copy small and the workspace whole', async () => {
    db.insert(schema.providerUsage)
      .values({ id: 'usage_trim_old', provider: 'test', operation: 'test', createdAt: '2020-01-01T00:00:00.000Z' })
      .run();
    db.insert(schema.providerUsage)
      .values({ id: 'usage_trim_new', provider: 'test', operation: 'test', createdAt: '2026-01-01T00:00:00.000Z' })
      .run();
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

    const copy = await copyOfTheDatabase();
    try {
      trimCopy(copy, { usageRows: 1, cacheBytes: 1000 });
      // The copy still holds the workspace and the newest usage row.
      expect(rowsIn(copy, 'companies')).toBe(db.select().from(schema.companies).all().length);
      expect(fs.readFileSync(copy).toString('latin1')).toContain('usage_trim_new');
      // The oldest history is gone from the copy.
      expect(rowsIn(copy, 'http_cache')).toBe(0);
    } finally {
      fs.rmSync(copy, { force: true });
    }
  });

  it('leaves the workspace itself untouched', async () => {
    db.insert(schema.providerUsage)
      .values({ id: 'usage_trim_kept', provider: 'test', operation: 'test', createdAt: '2020-01-01T00:00:00.000Z' })
      .run();
    const copy = await copyOfTheDatabase();
    try {
      trimCopy(copy, { usageRows: 1, cacheBytes: 1000 });
    } finally {
      fs.rmSync(copy, { force: true });
    }
    expect(db.select().from(schema.providerUsage).where(eq(schema.providerUsage.id, 'usage_trim_kept')).get()).toBeDefined();
  });
});
