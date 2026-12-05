import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';

/**
 * A page that was read has an answer, and the answer is kept.
 *
 * The sweep read the careers page of every company but never said what the
 * page answered, so the profile had to call a page it had already read
 * unknown. The status that was seen is the answer.
 */

let server: Server;
let base = '';

let recordCareersPageRoles: typeof import('../src/modules/signals/careers.js').recordCareersPageRoles;

const ALIVE = 'cmp_check_alive';
const GONE = 'cmp_check_gone';
const UNREACHABLE = 'cmp_check_unreachable';

beforeAll(async () => {
  runMigrations();
  server = createServer((req, res) => {
    const url = req.url ?? '';
    if (url.startsWith('/robots.txt')) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (url.startsWith('/gone')) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html><body>Not found</body></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><a href="/jobs/vp-of-sales"><h3>VP of Sales</h3></a></body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;

  for (const id of [ALIVE, GONE, UNREACHABLE]) {
    db.delete(schema.companies).where(eq(schema.companies.id, id)).run();
  }
  db.insert(schema.companies)
    .values({
      id: ALIVE,
      name: 'Alive Co',
      domain: 'alive.test',
      normalizedDomain: 'alive.test',
      normalizedName: 'alive co',
      discoverySource: 'test',
      careersUrl: base + '/careers',
    })
    .run();
  db.insert(schema.companies)
    .values({
      id: GONE,
      name: 'Gone Co',
      domain: 'gone.test',
      normalizedDomain: 'gone.test',
      normalizedName: 'gone co',
      discoverySource: 'test',
      careersUrl: base + '/gone',
    })
    .run();
  db.insert(schema.companies)
    .values({
      id: UNREACHABLE,
      name: 'Unreachable Co',
      domain: 'unreachable.test',
      normalizedDomain: 'unreachable.test',
      normalizedName: 'unreachable co',
      discoverySource: 'test',
      careersUrl: 'http://127.0.0.1:1/careers',
    })
    .run();

  ({ recordCareersPageRoles } = await import('../src/modules/signals/careers.js'));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the check of a careers page', () => {
  it('keeps the status a page that answered with', async () => {
    await recordCareersPageRoles({ limit: 50 });

    const alive = db.select().from(schema.companies).where(eq(schema.companies.id, ALIVE)).get();
    expect(alive?.careersRolesStatus).toBe('read');
    expect(alive?.careersCheckedAt).toBeTruthy();
    expect(alive?.careersCheckStatus).toBe('200');
  });

  it('records a page that is not there any more as a negative signal', async () => {
    const gone = db.select().from(schema.companies).where(eq(schema.companies.id, GONE)).get();
    expect(gone?.careersCheckedAt).toBeTruthy();
    expect(gone?.careersCheckStatus).toBe('404');

    const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, GONE)).all();
    expect(signals.some((signal) => signal.signalType === 'careers_page_gone')).toBe(true);
  });

  it('says nothing about a page that never answered', async () => {
    const unreachable = db.select().from(schema.companies).where(eq(schema.companies.id, UNREACHABLE)).get();
    expect(unreachable?.careersRolesStatus).toBe('error');
    // A request that never arrived is not evidence of anything.
    expect(unreachable?.careersCheckedAt).toBeFalsy();
  });
});
