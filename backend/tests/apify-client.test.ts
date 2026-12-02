import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { sqlite } from '../src/database/client.js';
import { ApifyClient } from '../src/integrations/apify/client.js';
import { discoverCompaniesOnGoogleMaps } from '../src/integrations/apify/maps.js';
import { getBudgetState, listApifyRuns } from '../src/integrations/apify/budget.js';
import type { GoogleMapsPlace } from '../src/integrations/apify/types.js';
import type { IcpSearchCriteria } from '../src/integrations/types.js';

interface FakeApify {
  baseUrl: string;
  runRequests: string[];
  maxChargeParams: (string | null)[];
  close: () => Promise<void>;
}

function loadFixture<T>(name: string): T {
  const url = new URL('./fixtures/apify/' + name, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as T;
}

const places = loadFixture<GoogleMapsPlace[]>('maps-places.json');

async function startFakeApify(items: Record<string, unknown>[]): Promise<FakeApify> {
  const runRequests: string[] = [];
  const maxChargeParams: (string | null)[] = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'POST' && /^\/v2\/acts\/.+\/runs$/.test(url.pathname)) {
      runRequests.push(url.pathname);
      maxChargeParams.push(url.searchParams.get('maxTotalChargeUsd'));
      req.on('data', () => undefined);
      req.on('end', () => send(201, { data: { id: 'RUN123', status: 'READY', defaultDatasetId: 'DS123' } }));
      return;
    }
    if (req.method === 'GET' && /^\/v2\/actor-runs\/.+$/.test(url.pathname)) {
      send(200, {
        data: {
          id: 'RUN123',
          status: 'SUCCEEDED',
          defaultDatasetId: 'DS123',
          usageTotalUsd: 0.0123,
          chargedEventCounts: { 'place-scraped': items.length },
        },
      });
      return;
    }
    if (req.method === 'GET' && /^\/v2\/datasets\/.+\/items$/.test(url.pathname)) {
      send(200, { data: items, total: items.length });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v2/users/me/usage/monthly') {
      send(200, {
        data: {
          usageCycle: { startAt: '2026-08-01T00:00:00.000Z', endAt: '2026-08-31T23:59:59.999Z' },
          totalUsageCreditsUsdAfterVolumeDiscount: 0.1431,
        },
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v2/users/me/limits') {
      send(200, { data: { limits: { maxMonthlyUsageUsd: 5 } } });
      return;
    }
    send(404, { error: { message: 'not found' } });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: 'http://127.0.0.1:' + address.port + '/v2',
    runRequests,
    maxChargeParams,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

const icp: IcpSearchCriteria = {
  industry: null,
  subIndustry: null,
  country: 'United States',
  state: 'New York',
  city: 'New York',
  keywords: ['coffee shop'],
};

let fake: FakeApify;

beforeAll(async () => {
  fake = await startFakeApify(places as unknown as Record<string, unknown>[]);
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  runMigrations();
  sqlite.exec('DELETE FROM apify_runs');
});

describe('Apify REST client', () => {
  it('translates an actor id into the path form the API expects', () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });
    return expect(client.startRun('vortex_data/google-maps', {}, { maxTotalChargeUsd: 0.1 })).resolves.toMatchObject({
      id: 'RUN123',
    });
  });

  it('sends the charge ceiling with the run so the platform enforces it', async () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });
    await client.startRun('vortex_data/google-maps', { searchStringsArray: ['coffee'] }, { maxTotalChargeUsd: 0.25 });
    expect(fake.runRequests[fake.runRequests.length - 1]).toContain('/v2/acts/vortex_data~google-maps/runs');
    expect(fake.maxChargeParams[fake.maxChargeParams.length - 1]).toBe('0.25');
  });

  it('reads the dataset of a finished run', async () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });
    const page = await client.getDatasetItems('DS123');
    expect(page.items).toHaveLength(2);
    expect(page.items[0]!.title).toBe('Bird & Branch Coffee Roasters');
  });

  it('computes the remaining platform credit from the account', async () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });
    const credit = await client.getRemainingPlatformCredit();
    expect(credit).not.toBeNull();
    expect(credit!.usedUsd).toBeCloseTo(0.1431, 6);
    expect(credit!.limitUsd).toBe(5);
    expect(credit!.remainingUsd).toBeCloseTo(4.8569, 6);
  });

  it('fails with a clear message when the API answers with an error', async () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl + '-broken' });
    await expect(client.getRun('RUN123')).rejects.toThrow(/not found \(404\)/);
  });
});

describe('Google Maps discovery against the fake API', () => {
  it('returns the mapped companies and books the run in the ledger', async () => {
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });
    const result = await discoverCompaniesOnGoogleMaps(icp, { count: 2, client });

    expect(result.companies).toHaveLength(2);
    expect(result.companies[0]!.name).toBe('Bird & Branch Coffee Roasters');
    expect(result.companies[0]!.source).toBe('google_maps_apify');
    expect(result.companies[1]!.domain).toBeNull();

    const run = listApifyRuns(1)[0]!;
    expect(run.status).toBe('succeeded');
    expect(run.apifyRunId).toBe('RUN123');
    expect(run.datasetId).toBe('DS123');
    expect(run.actualUnits).toBe(2);
    expect(run.actualCostUsd).toBeCloseTo(0.0123, 6);
    expect(run.maxTotalChargeUsd).toBeLessThanOrEqual(0.1);

    const state = getBudgetState();
    expect(state.spentUsd).toBeCloseTo(0.0123, 6);
    expect(state.remainingUsd).toBeCloseTo(5 - 0.0123, 6);
  });

  it('does not start a run when the budget does not allow it', async () => {
    sqlite
      .prepare(
        "INSERT INTO apify_runs (id, provider, actor_id, purpose, status, unit, estimated_units, estimated_cost_usd, actual_cost_usd, created_at) VALUES ('old', 'google_maps_apify', 'vortex_data/google-maps', 'company_discovery', 'succeeded', 'places', 1000, 0.7, 4.9999, '2026-01-01T00:00:00Z')",
      )
      .run();
    const before = fake.runRequests.length;
    const client = new ApifyClient({ token: 'test', baseUrl: fake.baseUrl });

    await expect(discoverCompaniesOnGoogleMaps(icp, { count: 2, client })).rejects.toThrow(/budget exhausted/);
    expect(fake.runRequests.length).toBe(before);
  });
});
