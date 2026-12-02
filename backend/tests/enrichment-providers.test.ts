import { beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';
import { runWaterfall } from '../src/modules/enrichment/waterfall.js';
import { DatabaseProvider, ApolloProvider, WebsiteProvider, WikipediaProvider } from '../src/modules/enrichment/providers.js';
import type { EnrichmentProvider } from '../src/modules/enrichment/provider.js';

beforeAll(() => {
  runMigrations();
});

const company = {
  id: 'cmp_provider_test',
  name: 'Provider Test Co',
  website: null,
  domain: 'provider-test.example',
  normalizedDomain: 'provider-test.example',
  normalizedName: 'provider test co',
  industry: null,
  subIndustry: null,
  description: null,
  products: null,
  targetCustomers: null,
  headquarters: null,
  country: null,
  state: null,
  city: null,
  employeeCount: null,
  revenueEstimate: null,
  fundingStage: null,
  technologies: [],
  linkedinUrl: null,
  careersUrl: null,
  companyStatus: null,
  discoverySource: 'test',
  discoverySourceUrl: null,
  firstDiscoveredAt: new Date().toISOString(),
  lastUpdatedAt: new Date().toISOString(),
  enrichmentStatus: 'discovered',
  confidence: 0,
  sizeBucket: null,
  mergedIntoId: null,
  notes: null,
} as never;

function fakeProvider(name: string, priority: number, fields: string[], values: Record<string, string>): EnrichmentProvider {
  return {
    name,
    priority,
    async enrichCompany() {
      return Object.entries(values).map(([field, value]) => ({ field, value, source: name }));
    },
    async enrichContact() {
      return [];
    },
    getAvailableFields(entityType: 'company' | 'contact') {
      return entityType === 'company' ? fields : [];
    },
    getProviderStatus() {
      return { name, configured: true, requiresKey: null, note: 'test provider' };
    },
    getUsageInformation() {
      return { name, calls: 0, failures: 0, lastUsedAt: null };
    },
  };
}

describe('enrichment provider architecture', () => {
  it('every built in provider implements the common interface', () => {
    const providers = [new DatabaseProvider(), new ApolloProvider(), new WebsiteProvider(), new WikipediaProvider()];
    for (const provider of providers) {
      expect(typeof provider.enrichCompany).toBe('function');
      expect(typeof provider.enrichContact).toBe('function');
      expect(typeof provider.getAvailableFields).toBe('function');
      expect(typeof provider.getProviderStatus).toBe('function');
      expect(typeof provider.getUsageInformation).toBe('function');
      expect(provider.getProviderStatus().name).toBe(provider.name);
      expect(Array.isArray(provider.getAvailableFields('company'))).toBe(true);
    }
  });

  it('orders providers by priority', () => {
    const providers = [new DatabaseProvider(), new ApolloProvider(), new WebsiteProvider(), new WikipediaProvider()];
    const sorted = [...providers].sort((a, b) => a.priority - b.priority);
    expect(sorted.map((p) => p.name)).toEqual(['database', 'apollo', 'company_website', 'wikipedia']);
  });

  it('fills a field from the first provider that can supply it', async () => {
    db.insert(schema.companies).values({ id: company.id, name: company.name }).run();
    const first = fakeProvider('primary', 1, ['industry'], { industry: 'B2B SaaS' });
    const second = fakeProvider('secondary', 2, ['industry', 'employeeCount'], { industry: 'Other', employeeCount: '120' });
    const result = await runWaterfall('company', company, { providers: [second, first], sufficiencyThreshold: 70 });
    expect(result.enrichedFields).toContain('industry');
    expect(result.providersUsed).toContain('primary');
    const stored = db.select().from(schema.enrichmentRecords).where(eqField('company', company.id, 'industry')).all();
    expect(stored.length).toBeGreaterThan(0);
    expect(stored[0]?.value).toBe('B2B SaaS');
  });

  it('continues to the next provider when a field is still missing', async () => {
    const primary = fakeProvider('primary_only', 1, ['industry'], {});
    const secondary = fakeProvider('secondary_only', 2, ['employeeCount'], { employeeCount: '250' });
    const result = await runWaterfall('company', company, { providers: [primary, secondary], sufficiencyThreshold: 70 });
    expect(result.enrichedFields).toContain('employeeCount');
    expect(result.providersUsed).toContain('secondary_only');
  });
});

function eqField(entityType: string, entityId: string, field: string) {
  const { and, eq } = require('drizzle-orm');
  return and(eq(schema.enrichmentRecords.entityType, entityType), eq(schema.enrichmentRecords.entityId, entityId), eq(schema.enrichmentRecords.field, field));
}