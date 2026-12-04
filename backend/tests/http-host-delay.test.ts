import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { runMigrations } from '../src/database/migrate.js';

let httpRequest: typeof import('../src/integrations/http/client.js').httpRequest;

const arrivals: number[] = [];
let server: Server;
let base = '';

beforeAll(async () => {
  runMigrations();
  ({ httpRequest } = await import('../src/integrations/http/client.js'));
  server = createServer((req, res) => {
    arrivals.push(Date.now());
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('small page');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the delay between two requests to one host', () => {
  it('keeps them apart when they start at the same time', async () => {
    arrivals.length = 0;
    const before = Date.now();
    await Promise.all([
      httpRequest({ provider: 'test', operation: 'delay', url: base + '/one', cacheTtlMs: 0, respectRobots: false, minDelayMs: 400 }),
      httpRequest({ provider: 'test', operation: 'delay', url: base + '/two', cacheTtlMs: 0, respectRobots: false, minDelayMs: 400 }),
      httpRequest({ provider: 'test', operation: 'delay', url: base + '/three', cacheTtlMs: 0, respectRobots: false, minDelayMs: 400 }),
    ]);
    arrivals.sort((a, b) => a - b);
    expect(arrivals.length).toBe(3);
    // The second request may not arrive before the first one is 400 ms old.
    expect(arrivals[1]! - arrivals[0]!).toBeGreaterThanOrEqual(350);
    expect(arrivals[2]! - arrivals[1]!).toBeGreaterThanOrEqual(350);
    expect(Date.now() - before).toBeGreaterThanOrEqual(700);
  });
});
