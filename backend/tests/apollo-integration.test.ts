import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { eq } from 'drizzle-orm';

/**
 * The Apollo integration is exercised against a local server that answers like
 * Apollo does, so no credit is spent and no request leaves the machine.
 *
 * The server answers in snake_case, the way Apollo does. The old integration
 * read camelCase and therefore stored nothing at all.
 */

let server: Server;
let base = '';

let searchCompaniesOnApollo: typeof import('../src/integrations/apollo/apollo.js').searchCompaniesOnApollo;
let enrichCompanyOnApollo: typeof import('../src/integrations/apollo/apollo.js').enrichCompanyOnApollo;
let getApolloJobPostings: typeof import('../src/integrations/apollo/apollo.js').getApolloJobPostings;
let ApolloProvider: typeof import('../src/modules/enrichment/providers.js').ApolloProvider;
let enrichCompany: typeof import('../src/modules/enrichment/enrichment.js').enrichCompany;
let recordHiringSignal: typeof import('../src/modules/signals/hiring.js').recordHiringSignal;
let db: typeof import('../src/database/client.js').db;
let schema: typeof import('../src/database/client.js').schema;

const ORGANIZATION = {
  id: 'apollo_org_1',
  name: 'Opengtm Testco',
  primary_domain: 'opengtm-testco.test',
  website_url: 'https://opengtm-testco.test',
  linkedin_url: 'https://linkedin.com/company/opengtm-testco',
  industry: 'computer software',
  industries: ['computer software', 'saas'],
  secondary_industries: ['b2b'],
  short_description: 'Opengtm Testco is a revenue operating system for sales teams.',
  city: 'Berlin',
  state: 'Berlin',
  country: 'Germany',
  estimated_num_employees: 42,
  organization_revenue: 6000000,
  annual_revenue: 6000000,
  latest_funding_stage: 'Series A',
  total_funding: 7950380,
  founded_year: 2021,
  technology_names: ['React', 'PostgreSQL', 'Segment'],
  keywords: ['revenue', 'sales'],
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    const send = (payload: unknown): void => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (url.startsWith('/api/v1/organizations/search')) {
      send({ organizations: [ORGANIZATION] });
      return;
    }
    if (url.startsWith('/api/v1/organizations/enrich')) {
      send({ organization: ORGANIZATION });
      return;
    }
    if (url.includes('/job_postings')) {
      send({
        organization_job_postings: [
          {
            id: 'job_1',
            title: 'GTM Engineer',
            url: 'https://opengtm-testco.test/jobs/gtm-engineer',
            city: 'Berlin',
            state: 'Berlin',
            country: 'Germany',
            posted_at: '2026-11-20T10:00:00.000Z',
          },
          {
            id: 'job_2',
            title: 'Warehouse Worker',
            url: 'https://opengtm-testco.test/jobs/warehouse',
            city: 'Berlin',
            country: 'Germany',
          },
        ],
      });
      return;
    }
    if (url.startsWith('/api/v1/mixed_people/organization_top_people')) {
      send({ people: [], contacts: [], organization: { id: ORGANIZATION.id, top_people_total: 0 } });
      return;
    }
    // Anything else is the website crawl of a company.
    send({ ok: true });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = 'http://127.0.0.1:' + port;

  process.env.APOLLO_API_KEY = 'test-key';
  process.env.APOLLO_API_BASE_URL = base + '/api/v1';

  const { runMigrations } = await import('../src/database/migrate.js');
  runMigrations();
  ({ searchCompaniesOnApollo, enrichCompanyOnApollo, getApolloJobPostings } = await import(
    '../src/integrations/apollo/apollo.js'
  ));
  ({ ApolloProvider } = await import('../src/modules/enrichment/providers.js'));
  ({ enrichCompany } = await import('../src/modules/enrichment/enrichment.js'));
  ({ recordHiringSignal } = await import('../src/modules/signals/hiring.js'));
  ({ db, schema } = await import('../src/database/client.js'));
});

afterAll(async () => {
  delete process.env.APOLLO_API_KEY;
  delete process.env.APOLLO_API_BASE_URL;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function eqId(id: string): ReturnType<typeof import('drizzle-orm').eq> {
  return eq(schema.companies.id, id);
}

function eqCompany(id: string): ReturnType<typeof import('drizzle-orm').eq> {
  return eq(schema.buyingSignals.companyId, id);
}

function addCompany(id: string, domain: string): void {
  db.insert(schema.companies)
    .values({
      id,
      name: 'Opengtm Testco',
      domain,
      normalizedDomain: domain,
      normalizedName: 'acme gtm',
      technologies: [],
    } as never)
    .run();
}

describe('the Apollo integration', () => {
  it('maps the organization search onto the fields of a company', async () => {
    const results = await searchCompaniesOnApollo(
      { industry: 'computer software', country: 'Germany', employeeMin: 11, employeeMax: 50, keywords: ['revenue'] },
      10,
    );

    expect(results).toHaveLength(1);
    const company = results[0];
    expect(company.name).toBe('Opengtm Testco');
    expect(company.domain).toBe('opengtm-testco.test');
    expect(company.website).toBe('https://opengtm-testco.test');
    expect(company.industry).toBe('computer software');
    expect(company.subIndustry).toBe('saas');
    expect(company.description).toBe('Opengtm Testco is a revenue operating system for sales teams.');
    expect(company.employeeCount).toBe(42);
    expect(company.linkedinUrl).toBe('https://linkedin.com/company/opengtm-testco');
    expect(company.country).toBe('Germany');
    expect(company.headquarters).toBe('Berlin, Berlin, Germany');
    // The organization id is the key of the company inside Apollo.
    expect((company.raw as Record<string, unknown>).apolloOrganizationId).toBe('apollo_org_1');
  });

  it('reads the fields the search does not answer from the enrichment', async () => {
    const outcome = await enrichCompanyOnApollo({ domain: 'opengtm-testco.test' });

    expect(outcome.status).toBe('ok');
    if (outcome.status !== 'ok') return;
    expect(outcome.organization.id).toBe('apollo_org_1');
    expect(outcome.organization.latest_funding_stage).toBe('Series A');
    expect(outcome.organization.annual_revenue).toBe(6000000);
  });

  it('fills the fields the criteria engine could not judge', async () => {
    addCompany('cmp_apollo', 'opengtm-testco.test');

    const candidates = await new ApolloProvider().enrichCompany({
      id: 'cmp_apollo',
      name: 'Opengtm Testco',
      domain: 'opengtm-testco.test',
      normalizedDomain: 'opengtm-testco.test',
      normalizedName: 'acme gtm',
      technologies: [],
    } as never);

    const byField = new Map(candidates.map((candidate) => [candidate.field, candidate.value]));
    expect(byField.get('fundingStage')).toBe('Series A');
    expect(byField.get('revenueEstimate')).toBe(6000000);
    expect(byField.get('employeeCount')).toBe(42);
    expect(byField.get('description')).toContain('revenue operating system');
    expect(byField.get('state')).toBe('Berlin');
    expect(byField.get('city')).toBe('Berlin');
    expect(String(byField.get('technologies'))).toContain('PostgreSQL');

    // The organization id is kept on the company, because the job postings are
    // only reachable by it.
    const row = db.select().from(schema.companies).where(eqId('cmp_apollo')).get();
    expect(row?.apolloOrganizationId).toBe('apollo_org_1');
  });

  it('puts the funding stage, the revenue and the size on the company', async () => {
    addCompany('cmp_apollo_full', 'opengtm-testco.test');

    await enrichCompany('cmp_apollo_full');

    const row = db.select().from(schema.companies).where(eqId('cmp_apollo_full')).get();
    expect(row?.fundingStage).toBe('Series A');
    expect(row?.revenueEstimate).toBe(6000000);
    expect(row?.employeeCount).toBe(42);
    expect(row?.technologies).toContain('PostgreSQL');
  });

  it('turns the job postings of a company into a hiring signal', async () => {
    addCompany('cmp_apollo_jobs', 'opengtm-testco.test');
    const postings = await getApolloJobPostings('apollo_org_1');

    expect(postings).toHaveLength(2);
    expect(postings[0]?.title).toBe('GTM Engineer');
    expect(postings[0]?.publishedAt).toBe('2026-11-20T10:00:00.000Z');

    const written = recordHiringSignal(
      'cmp_apollo_jobs',
      'Opengtm Testco',
      [{ title: 'GTM Engineer', url: 'https://opengtm-testco.test/jobs/gtm-engineer', publishedAt: '2026-11-20T10:00:00.000Z' }],
      { departments: ['sales'], targetJobTitles: ['GTM Engineer'], technologies: [] },
      'apollo',
    );
    expect(written).toBe(true);

    const signals = db.select().from(schema.buyingSignals).where(eqCompany('cmp_apollo_jobs')).all();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.signalType).toBe('hiring_sales_team');
    expect(signals[0]?.sourceUrl).toBe('https://opengtm-testco.test/jobs/gtm-engineer');
    expect(signals[0]?.evidence).toContain('GTM Engineer');
  });

  it('does not count the same posting twice', () => {
    const before = db.select().from(schema.buyingSignals).where(eqCompany('cmp_apollo_jobs')).all();

    recordHiringSignal(
      'cmp_apollo_jobs',
      'Opengtm Testco',
      [{ title: 'GTM Engineer', url: 'https://opengtm-testco.test/jobs/gtm-engineer', publishedAt: '2026-11-20T10:00:00.000Z' }],
      { departments: ['sales'], targetJobTitles: ['GTM Engineer'], technologies: [] },
      'apollo',
    );

    const after = db.select().from(schema.buyingSignals).where(eqCompany('cmp_apollo_jobs')).all();
    // The wording is rewritten, but the posting is never counted twice.
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(before[0]?.id);
  });
});
