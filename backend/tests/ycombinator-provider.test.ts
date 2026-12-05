import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';

/**
 * The YC directory provider against a local server that answers like the
 * directory does: the page hands out the credential of the search index and
 * the index answers with the companies.
 */

let server: Server;
let base = '';

let searchYcCompanies: typeof import('../src/integrations/ycombinator/ycombinator.js').searchYcCompanies;
let parseLocation: typeof import('../src/integrations/ycombinator/ycombinator.js').parseLocation;

const HITS = [
  {
    name: 'Acme SaaS',
    slug: 'acme-saas',
    website: 'https://www.acme-saas.com',
    one_liner: 'The revenue operating system for sales teams.',
    long_description: 'Acme SaaS is a subscription platform for go-to-market teams.',
    team_size: 42,
    industries: ['B2B', 'Productivity'],
    subindustry: 'B2B -> Productivity',
    regions: ['United States of America', 'Remote'],
    tags: ['SaaS', 'B2B'],
    isHiring: true,
    batch: 'Winter 2021',
    stage: 'Growth',
    status: 'Active',
    all_locations: 'San Francisco, CA, USA; Remote',
  },
  {
    name: 'Big Corp',
    slug: 'big-corp',
    website: 'https://big-corp.com',
    one_liner: 'Enterprise software for the fortune 500.',
    long_description: 'Big Corp sells enterprise software to large companies.',
    team_size: 4000,
    industries: ['B2B'],
    subindustry: 'B2B -> Productivity',
    regions: ['United States of America'],
    tags: ['SaaS'],
    isHiring: false,
    batch: 'Summer 2012',
    status: 'Active',
    all_locations: 'New York, NY, USA',
  },
  {
    name: 'Consumer App',
    slug: 'consumer-app',
    website: 'https://consumer-app.com',
    one_liner: 'An app for your phone.',
    long_description: 'Consumer App is a mobile app for games.',
    team_size: 12,
    industries: ['Consumer'],
    subindustry: 'Consumer -> Mobile',
    regions: ['United States of America'],
    tags: ['Mobile'],
    isHiring: false,
    batch: 'Summer 2023',
    status: 'Active',
  },
  {
    name: 'Bought Out',
    slug: 'bought-out',
    website: 'https://bought-out.com',
    one_liner: 'A SaaS platform for finance teams.',
    long_description: 'Bought Out sells subscription software and was acquired.',
    team_size: 30,
    industries: ['B2B', 'Finance and Accounting'],
    subindustry: 'B2B -> Finance and Accounting',
    regions: ['United States of America'],
    tags: ['SaaS'],
    isHiring: false,
    batch: 'Summer 2015',
    status: 'Acquired',
  },
];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    if (url.startsWith('/robots.txt')) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (url.startsWith('/companies')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<html><body><script nonce="">window.AlgoliaOpts = {"app":"TESTAPP","key":"test-key","valid_until":1796562918};</script></body></html>',
      );
      return;
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      // The search is split into one query per industry of the directory. The
      // first call asks for those industries, the second one asks for the
      // companies of each of them.
      if (body.includes('facets=')) {
        res.end(JSON.stringify({ results: [{ facets: { subindustry: { 'B2B -> Productivity': 2, 'B2B': 1 } } }] }));
        return;
      }
      res.end(JSON.stringify({ results: [{ nbHits: HITS.length, hits: HITS }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;

  process.env.YC_ALGOLIA_BASE_URL = base;
  ({ searchYcCompanies, parseLocation } = await import('../src/integrations/ycombinator/ycombinator.js'));
});

afterAll(async () => {
  delete process.env.YC_ALGOLIA_BASE_URL;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the YC directory provider', () => {
  it('maps a startup of the directory onto the fields of a company', async () => {
    const results = await searchYcCompanies(
      { industry: 'Software', country: 'United States', employeeMin: 5, employeeMax: 200, keywords: ['saas'] },
      50,
    );

    expect(results).toHaveLength(1);
    const company = results[0];
    expect(company.name).toBe('Acme SaaS');
    expect(company.domain).toBe('acme-saas.com');
    expect(company.website).toBe('https://www.acme-saas.com');
    expect(company.employeeCount).toBe(42);
    expect(company.industry).toBe('Software');
    expect(company.subIndustry).toBe('SaaS');
    expect(company.country).toBe('United States');
    expect(company.city).toBe('San Francisco');
    expect(company.state).toBe('CA');
    expect(company.companyStatus).toBe('startup');
    expect(company.description).toContain('subscription platform');
    expect(company.source).toBe('ycombinator');
    expect(company.sourceUrl).toBe('https://www.ycombinator.com/companies/acme-saas');
  });

  it('leaves out a company that is too big for the profile', async () => {
    const results = await searchYcCompanies(
      { industry: 'Software', country: 'United States', employeeMin: 5, employeeMax: 200, keywords: ['saas'] },
      50,
    );
    expect(results.map((company) => company.name)).not.toContain('Big Corp');
  });

  it('leaves out a company that does not say it is the kind of company the profile wants', async () => {
    const results = await searchYcCompanies(
      { industry: 'Software', country: 'United States', employeeMin: 5, employeeMax: 200, keywords: ['saas'] },
      50,
    );
    expect(results.map((company) => company.name)).not.toContain('Consumer App');
  });

  it('leaves out a company that has been bought', async () => {
    const results = await searchYcCompanies(
      { industry: 'Software', country: 'United States', employeeMin: 5, employeeMax: 200, keywords: ['saas'] },
      50,
    );
    expect(results.map((company) => company.name)).not.toContain('Bought Out');
  });

  it('reads the place of a company from the one line the directory gives', () => {
    expect(parseLocation('San Francisco, CA, USA; Remote')).toEqual({
      city: 'San Francisco',
      state: 'CA',
      country: 'United States',
    });
    expect(parseLocation('New York, NY, USA')).toEqual({ city: 'New York', state: 'NY', country: 'United States' });
    expect(parseLocation(null)).toEqual({ city: null, state: null, country: null });
  });
});
