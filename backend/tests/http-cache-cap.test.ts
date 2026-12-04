import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';

let httpRequest: typeof import('../src/integrations/http/client.js').httpRequest;
let pruneHttpCache: typeof import('../src/integrations/http/client.js').pruneHttpCache;
let sqlite: typeof import('../src/database/client.js').sqlite;

const SMALL = 'x'.repeat(1_000);
const LARGE = 'y'.repeat(400_000);

let server: Server;
let base = '';

beforeAll(async () => {
  runMigrations();
  ({ httpRequest, pruneHttpCache } = await import('../src/integrations/http/client.js'));
  ({ sqlite } = await import('../src/database/client.js'));
  server = createServer((req, res) => {
    if (req.url === '/small') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(SMALL);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(LARGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function cachedRows(url: string): number {
  const row = sqlite.prepare('SELECT COUNT(*) AS count FROM http_cache WHERE url = ?').get(url) as { count: number } | undefined;
  return row?.count ?? 0;
}

describe('the http cache keeps the database small', () => {
  it('caches a normal page', async () => {
    const url = base + '/small';
    sqlite.prepare('DELETE FROM http_cache WHERE url = ?').run(url);
    const response = await httpRequest({ provider: 'test', operation: 'cache', url, cacheTtlMs: 60_000, respectRobots: false });
    expect(response.ok).toBe(true);
    expect(response.body.length).toBe(SMALL.length);
    expect(cachedRows(url)).toBe(1);
  });

  it('serves a very large page but does not keep it', async () => {
    const url = base + '/large';
    sqlite.prepare('DELETE FROM http_cache WHERE url = ?').run(url);
    const response = await httpRequest({ provider: 'test', operation: 'cache', url, cacheTtlMs: 60_000, respectRobots: false });
    expect(response.ok).toBe(true);
    // The page is still returned in full, only the storage is skipped.
    expect(response.body.length).toBe(LARGE.length);
    expect(cachedRows(url)).toBe(0);
  });

  it('drops the pages that were stored before there was a limit', () => {
    const url = base + '/old-large';
    sqlite
      .prepare(
        'INSERT OR REPLACE INTO http_cache (id, cache_key, url, status, content_type, body, fetched_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('cache-old', 'cache-old', url, 200, '{}', LARGE, new Date().toISOString(), new Date(Date.now() + 60_000).toISOString());
    expect(cachedRows(url)).toBe(1);
    pruneHttpCache();
    expect(cachedRows(url)).toBe(0);
  });
});
