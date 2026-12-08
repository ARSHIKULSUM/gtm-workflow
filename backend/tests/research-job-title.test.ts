import { describe, expect, it } from 'vitest';
import { extractJobPostings, extractStructuredJobPostings } from '../src/integrations/research/website.js';
import { signalSubjectLine } from '../src/modules/outreach/generator.js';

const JOB_PAGE = `
<html><body><ul>
  <li><a href="/careers/position/sales-strategist-123">
    <span>Sales Strategist</span><span>London or San Francisco</span><span>On-site</span><span>Apply</span>
  </a></li>
  <li><a href="/careers/position/ae-456"><h3>Senior Account Executive</h3><span>Remote</span></a></li>
</ul></body></html>`;

const JOB_PAGE_RUN_TOGETHER = `
<html><body><ul>
  <li><a href="/careers/position/sales-strategist-999">Sales Strategist<span>London or San Francisco &middot; On-site</span><span>Apply</span></a></li>
</ul></body></html>`;

const STRUCTURED_PAGE = `
<html><body><script type="application/ld+json">
{"@context":"https://schema.org","@type":"JobPosting","title":"Sales Strategist",
 "datePosted":"2024-11-23","url":"/public/careers/position/sales-strategist-5e67",
 "jobLocation":[{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"London","addressCountry":"United Kingdom"}}],
 "description":"<p>Own the pipeline for the health data API.</p>"}
</script></body></html>`;

describe('the title of a role on a careers page', () => {
  it('does not run into the location badge', () => {
    const jobs = extractJobPostings(JOB_PAGE, 'https://example.com/careers');
    const strategist = jobs.find((job) => job.url.includes('sales-strategist'));
    expect(strategist?.title).toBe('Sales Strategist');
  });

  it('does not run into the location badge when the markup has no space', () => {
    const jobs = extractJobPostings(JOB_PAGE_RUN_TOGETHER, 'https://example.com/careers');
    const strategist = jobs.find((job) => job.url.includes('sales-strategist'));
    expect(strategist?.title).toBe('Sales Strategist');
  });

  it('prefers the heading when the link has one', () => {
    const jobs = extractJobPostings(JOB_PAGE, 'https://example.com/careers');
    const account = jobs.find((job) => job.url.includes('ae-456'));
    expect(account?.title).toBe('Senior Account Executive');
  });
});

describe('the roles a company publishes as structured data', () => {
  it('reads the exact title, the link and the date', () => {
    const jobs = extractStructuredJobPostings(STRUCTURED_PAGE, 'https://tryterra.co/careers');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Sales Strategist');
    expect(jobs[0]?.url).toBe('https://tryterra.co/public/careers/position/sales-strategist-5e67');
    expect(jobs[0]?.postedAt).toBe('2024-11-23');
    expect(jobs[0]?.location).toContain('London');
  });

  it('is part of what the page yields', () => {
    const jobs = extractJobPostings(STRUCTURED_PAGE, 'https://tryterra.co/careers');
    expect(jobs.some((job) => job.title === 'Sales Strategist')).toBe(true);
  });
});

describe('the subject line of a message', () => {
  it('names the revenue team when the company is hiring one', () => {
    expect(signalSubjectLine('hiring_sales_team', 'Mattermost')).toBe('Expanding the revenue team at Mattermost');
    expect(signalSubjectLine('hiring_revops', 'Mattermost')).toBe('Building the revenue operations team at Mattermost');
  });
});
