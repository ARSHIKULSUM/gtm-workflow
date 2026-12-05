import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';

let server: Server;
let base = '';

let recordCareersPageRoles: typeof import('../src/modules/signals/careers.js').recordCareersPageRoles;

const COMPANY_ID = 'cmp_careers_runner';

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
    res.end(
      '<html><body><a href="/jobs/vp-of-sales"><h3>VP of Sales</h3></a><a href="/jobs/backend-engineer"><h3>Backend Engineer</h3></a></body></html>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;

  db.insert(schema.companies)
    .values({
      id: COMPANY_ID,
      name: 'Acme SaaS',
      domain: 'acme.test',
      normalizedDomain: 'acme.test',
      normalizedName: 'acme saas',
      discoverySource: 'test',
      careersUrl: base + '/careers',
    })
    .run();
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, COMPANY_ID)).run();

  ({ recordCareersPageRoles } = await import('../src/modules/signals/careers.js'));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the roles on the careers pages of the companies', () => {
  it('reads the revenue roles and records them as a hiring signal', async () => {
    const report = await recordCareersPageRoles({ limit: 5 });
    expect(report.checked).toBeGreaterThanOrEqual(1);
    expect(report.withRoles).toBeGreaterThanOrEqual(1);
    expect(report.signals).toBeGreaterThanOrEqual(1);

    const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, COMPANY_ID)).all();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.signalType).toBe('hiring_sales_team');
    expect(signals[0]?.evidence).toContain('VP of Sales');
  });

  it('does not write the same role twice', async () => {
    await recordCareersPageRoles({ limit: 5 });
    const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, COMPANY_ID)).all();
    expect(signals).toHaveLength(1);
  });
});
