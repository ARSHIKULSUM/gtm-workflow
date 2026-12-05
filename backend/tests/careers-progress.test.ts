import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';

/**
 * The sweep has to move on.
 *
 * The sweep reads the careers page of every company once. It used to start
 * at the same company every round, so it read the same pages again and again
 * and never reached the others.
 */

let server: Server;
let base = '';

let recordCareersPageRoles: typeof import('../src/modules/signals/careers.js').recordCareersPageRoles;

const FIRST = 'cmp_careers_progress_a';
const SECOND = 'cmp_careers_progress_b';

beforeAll(async () => {
  runMigrations();
  server = createServer((req, res) => {
    const url = req.url ?? '';
    if (url.startsWith('/robots.txt')) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><a href="/jobs/vp-of-sales"><h3>VP of Sales</h3></a></body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;

  db.delete(schema.companies).where(eq(schema.companies.id, FIRST)).run();
  db.delete(schema.companies).where(eq(schema.companies.id, SECOND)).run();
  db.insert(schema.companies)
    .values({
      id: FIRST,
      name: 'Progress Co A',
      domain: 'progress-a.test',
      normalizedDomain: 'progress-a.test',
      normalizedName: 'progress co a',
      discoverySource: 'test',
      careersUrl: base + '/careers',
    })
    .run();
  db.insert(schema.companies)
    .values({
      id: SECOND,
      name: 'Progress Co B',
      domain: 'progress-b.test',
      normalizedDomain: 'progress-b.test',
      normalizedName: 'progress co b',
      discoverySource: 'test',
      careersUrl: base + '/careers',
    })
    .run();

  ({ recordCareersPageRoles } = await import('../src/modules/signals/careers.js'));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the sweep over the careers pages', () => {
  it('reads a page that was never read', async () => {
    const report = await recordCareersPageRoles({ limit: 50 });
    expect(report.checked).toBeGreaterThan(0);
    const first = db.select().from(schema.companies).where(eq(schema.companies.id, FIRST)).get();
    expect(first?.careersRolesAt).toBeTruthy();
    expect(first?.careersRolesStatus).toBe('read');
  });

  it('does not read the same page again', async () => {
    const before = db.select().from(schema.companies).where(eq(schema.companies.id, FIRST)).get();
    const report = await recordCareersPageRoles({ limit: 50 });
    const after = db.select().from(schema.companies).where(eq(schema.companies.id, FIRST)).get();
    // The page was read before, so it is not read again.
    expect(after?.careersRolesAt).toBe(before?.careersRolesAt);
    expect(report.alreadyRead).toBeGreaterThan(0);
  });

  it('says how many pages are left', async () => {
    const report = await recordCareersPageRoles({ limit: 50 });
    expect(report.remaining).toBeGreaterThanOrEqual(0);
    // Every page of this run was read, so none of them is left.
    const first = db.select().from(schema.companies).where(eq(schema.companies.id, FIRST)).get();
    const second = db.select().from(schema.companies).where(eq(schema.companies.id, SECOND)).get();
    expect(first?.careersRolesAt).toBeTruthy();
    expect(second?.careersRolesAt).toBeTruthy();
  });
});
