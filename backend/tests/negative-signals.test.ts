import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';

let detectNegativeSignals: typeof import('../src/modules/signals/negative.js').detectNegativeSignals;
let companiesWithoutCareersPage: typeof import('../src/modules/signals/negative.js').companiesWithoutCareersPage;
let db: typeof import('../src/database/client.js').db;
let schema: typeof import('../src/database/client.js').schema;

let server: Server;
let base = '';

beforeAll(async () => {
  runMigrations();
  ({ detectNegativeSignals, companiesWithoutCareersPage } = await import('../src/modules/signals/negative.js'));
  ({ db, schema } = await import('../src/database/client.js'));
  server = createServer((req, res) => {
    if (req.url === '/gone') {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html><body>Not found</body></html>');
      return;
    }
    if (req.url === '/dead') {
      res.writeHead(410, { 'content-type': 'text/html' });
      res.end('<html><body>Gone</body></html>');
      return;
    }
    if (req.url === '/robots.txt') {
      res.writeHead(404);
      res.end('');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body>Jobs</body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function addCompany(id: string, careersUrl: string | null): void {
  db.insert(schema.companies)
    .values({
      id,
      name: id,
      domain: id + '.com',
      normalizedDomain: id + '.com',
      normalizedName: id,
      technologies: [],
      careersUrl,
    } as never)
    .run();
}

describe('the negative signal engine', () => {
  it('records a company whose careers page is gone', async () => {
    addCompany('cmp_gone', base + '/gone');
    addCompany('cmp_dead', base + '/dead');
    addCompany('cmp_alive', base + '/alive');
    addCompany('cmp_unreachable', 'http://127.0.0.1:1/nothing');

    const report = await detectNegativeSignals({ limit: 10 });

    expect(report.checked).toBe(4);
    expect(report.gone).toBe(2);
    expect(report.alive).toBe(1);
    // A page that never answered is not evidence, so it is not counted.
    expect(report.unknown).toBe(1);
    expect(report.signals.map((signal) => signal.companyId).sort()).toEqual(['cmp_dead', 'cmp_gone']);

    // The signal is kept on the company.
    const signals = db.select().from(schema.buyingSignals).all();
    const negative = signals.filter((signal) => signal.signalType === 'careers_page_gone');
    expect(negative.length).toBe(2);
    expect(negative[0]?.evidence).toContain('answered');

    // The check is remembered, so the criterion knows it ran.
    const alive = db.select().from(schema.companies).all().find((company) => company.id === 'cmp_alive');
    expect(alive?.careersCheckedAt).toBeTruthy();
    expect(alive?.careersCheckStatus).toBe('200');
    expect(companiesWithoutCareersPage().map((company) => company.companyId).sort()).toEqual(['cmp_dead', 'cmp_gone']);
  });

  it('does not record the same negative signal twice', async () => {
    const before = db.select().from(schema.buyingSignals).all().filter((signal) => signal.signalType === 'careers_page_gone').length;
    await detectNegativeSignals({ limit: 10 });
    const after = db.select().from(schema.buyingSignals).all().filter((signal) => signal.signalType === 'careers_page_gone').length;
    expect(after).toBe(before);
  });
});
