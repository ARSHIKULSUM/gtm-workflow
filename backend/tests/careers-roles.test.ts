import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runMigrations } from '../src/database/migrate.js';
import { db, schema } from '../src/database/client.js';
import { extractJobPostings } from '../src/integrations/research/website.js';
import { isRevenueRole } from '../src/integrations/roles.js';
import { recordHiringSignal } from '../src/modules/signals/hiring.js';

const COMPANY_ID = 'cmp_careers_roles';

const CAREERS_PAGE = `<html><body>
  <h1>Open roles</h1>
  <a href="/jobs/vp-of-sales"><h3>VP of Sales</h3><span>San Francisco</span></a>
  <a href="/jobs/sales-development-representative"><h3>Sales Development Representative</h3></a>
  <a href="/jobs/backend-engineer"><h3>Backend Engineer</h3></a>
  <a href="/about">About us</a>
</body></html>`;

beforeAll(() => {
  runMigrations();
  db.insert(schema.companies)
    .values({
      id: COMPANY_ID,
      name: 'Acme SaaS',
      domain: 'acme.test',
      normalizedDomain: 'acme.test',
      normalizedName: 'acme saas',
      discoverySource: 'test',
    })
    .run();
  db.delete(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, COMPANY_ID)).run();
});

describe('the roles on a careers page', () => {
  it('reads the open roles and keeps the revenue ones', () => {
    const postings = extractJobPostings(CAREERS_PAGE, 'https://acme.test/careers');
    const titles = postings.map((posting) => posting.title);
    expect(titles).toContain('VP of Sales');
    expect(titles).toContain('Backend Engineer');
    // A link that is not a role is not a role.
    expect(titles).not.toContain('About us');

    const revenueRoles = postings.filter((posting) => isRevenueRole(posting.title));
    expect(revenueRoles.map((posting) => posting.title)).toContain('VP of Sales');
    expect(revenueRoles.map((posting) => posting.title)).not.toContain('Backend Engineer');
  });

  it('turns the revenue roles into a hiring signal', () => {
    const postings = extractJobPostings(CAREERS_PAGE, 'https://acme.test/careers');
    const revenueJobs = postings
      .filter((posting) => isRevenueRole(posting.title))
      .map((posting) => ({ title: posting.title, url: posting.url, publishedAt: posting.postedAt }));

    const written = recordHiringSignal(
      COMPANY_ID,
      'Acme SaaS',
      revenueJobs,
      { departments: ['sales'], targetJobTitles: ['VP of Sales'], technologies: [] },
      'company_website',
    );
    expect(written).toBe(true);

    const signals = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.companyId, COMPANY_ID)).all();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.signalType).toBe('hiring_sales_team');
    expect(signals[0]?.evidence).toContain('VP of Sales');
    expect(signals[0]?.sourceUrl).toContain('/jobs/vp-of-sales');
  });
});
