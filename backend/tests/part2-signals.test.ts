import { describe, expect, it } from 'vitest';
import {
  confidenceFor,
  detectSignals,
  evidenceQualityFor,
  interpretationFor,
  priorityFor,
  recencyScoreFor,
  relevanceFor,
} from '../src/modules/signals/detector.js';
import { extractArticleLinks, extractJobPostings, extractPublishedDate } from '../src/integrations/research/website.js';
import type { ResearchSourceItem } from '../src/integrations/research/types.js';

const CONTEXT = {
  targetDepartments: ['sales', 'revenue'],
  targetTitles: ['VP of Sales'],
  targetTechnologies: ['Salesforce'],
  detectedTechnologies: ['Salesforce', 'HubSpot'],
};

function source(partial: Partial<ResearchSourceItem>): ResearchSourceItem {
  return {
    provider: 'company_website',
    sourceType: 'news',
    title: null,
    url: 'https://example.com/post',
    publishedAt: null,
    snippet: null,
    relevance: 0.5,
    isPersonLevel: false,
    ...partial,
  };
}

const NOW = Date.parse('2026-06-01T00:00:00Z');

describe('buying signal detection', () => {
  it('detects hiring expansion from several revenue roles', () => {
    const signals = detectSignals(
      [
        source({ sourceType: 'job', title: 'Sales Development Representative', url: 'https://example.com/jobs/sdr' }),
        source({ sourceType: 'job', title: 'Account Executive', url: 'https://example.com/jobs/ae' }),
        source({ sourceType: 'job', title: 'Backend Engineer', url: 'https://example.com/jobs/be' }),
      ],
      CONTEXT,
    );
    const hiring = signals.find((signal) => signal.signalType === 'hiring_sales_team');
    expect(hiring).toBeDefined();
    expect(hiring!.title).toContain('2');
    expect(hiring!.sourceUrl).toContain('/jobs/');
  });

  it('does not fire hiring expansion on a single role', () => {
    const signals = detectSignals(
      [source({ sourceType: 'job', title: 'Account Executive', url: 'https://example.com/jobs/ae' })],
      CONTEXT,
    );
    expect(signals.some((signal) => signal.signalType === 'hiring_expansion')).toBe(false);
  });

  it('detects a funding announcement with the source sentence', () => {
    const signals = detectSignals(
      [
        source({
          title: 'Acme raises a Series B',
          snippet: 'Acme has raised a $20 million Series B to expand its sales team across Europe and North America.',
          url: 'https://example.com/funding',
          publishedAt: '2026-05-01',
        }),
      ],
      CONTEXT,
    );
    const funding = signals.find((signal) => signal.signalType === 'funding_announcement');
    expect(funding).toBeDefined();
    expect(funding!.evidence).toContain('Series B');
    expect(funding!.sourceUrl).toBe('https://example.com/funding');
  });

  it('detects new leadership', () => {
    const signals = detectSignals(
      [
        source({
          title: 'Acme appoints a new VP of Sales',
          snippet: 'Jane Doe joins Acme as VP of Sales to lead the next phase of growth.',
          url: 'https://example.com/leadership',
        }),
      ],
      CONTEXT,
    );
    expect(signals.some((signal) => signal.signalType === 'new_leadership')).toBe(true);
  });

  it('detects market expansion', () => {
    const signals = detectSignals(
      [
        source({
          title: 'Acme expands into the German market',
          snippet: 'Acme is opening an office in Berlin as it expands into the European market.',
          url: 'https://example.com/expansion',
        }),
      ],
      CONTEXT,
    );
    expect(signals.some((signal) => signal.signalType === 'market_expansion')).toBe(true);
  });

  it('detects technology adoption', () => {
    const signals = detectSignals(
      [
        source({
          title: 'Acme adopts Salesforce',
          snippet: 'Acme has implemented Salesforce for its revenue team.',
          url: 'https://example.com/stack',
        }),
      ],
      CONTEXT,
    );
    const adoption = signals.find((signal) => signal.signalType === 'technology_adoption');
    expect(adoption).toBeDefined();
    expect(adoption!.title.toLowerCase()).toContain('salesforce');
  });

  it('produces no signal without evidence', () => {
    expect(detectSignals([source({ title: 'Acme homepage', snippet: 'We build software.' })], CONTEXT)).toHaveLength(0);
  });

  it('never presents an interpretation as a confirmed problem', () => {
    const signals = detectSignals(
      [
        source({
          title: 'Acme raises a Series B',
          snippet: 'Acme has raised funding for expansion.',
          url: 'https://example.com/funding',
        }),
      ],
      CONTEXT,
    );
    const funding = signals.find((signal) => signal.signalType === 'funding_announcement');
    expect(interpretationFor(funding!)).toMatch(/may|prepar/);
  });
});

describe('signal scoring', () => {
  it('scores recency from the publication date', () => {
    expect(recencyScoreFor(new Date(NOW - 10 * 86400000).toISOString(), NOW)).toBe(100);
    expect(recencyScoreFor(new Date(NOW - 60 * 86400000).toISOString(), NOW)).toBe(85);
    expect(recencyScoreFor(new Date(NOW - 200 * 86400000).toISOString(), NOW)).toBe(70);
    expect(recencyScoreFor(new Date(NOW - 1000 * 86400000).toISOString(), NOW)).toBe(35);
    expect(recencyScoreFor(null, NOW)).toBe(25);
  });

  it('scores evidence quality by source type', () => {
    const news = evidenceQualityFor(source({ sourceType: 'news', publishedAt: '2026-05-01', snippet: 'x'.repeat(120) }));
    const encyclopedia = evidenceQualityFor(source({ sourceType: 'encyclopedia', publishedAt: '2026-05-01', snippet: 'x'.repeat(120) }));
    expect(news).toBeGreaterThan(encyclopedia);
    expect(evidenceQualityFor(source({ sourceType: 'web', snippet: 'short' }))).toBeLessThan(60);
  });

  it('scores relevance against the ICP context', () => {
    const hiring = {
      signalType: 'hiring_expansion' as const,
      title: 'Hiring sales roles',
      description: '',
      evidence: 'Sales Development Representative, Account Executive',
      sourceUrl: 'https://example.com/jobs',
      sourceTitle: null,
      publishedAt: null,
    };
    expect(relevanceFor(hiring, CONTEXT)).toBeGreaterThan(80);
    const adoption = {
      ...hiring,
      signalType: 'technology_adoption' as const,
      title: 'Adopted Salesforce',
      evidence: 'The company implemented Salesforce',
    };
    expect(relevanceFor(adoption, CONTEXT)).toBeGreaterThan(80);
  });

  it('keeps confidence and priority inside 0-100 and ordered', () => {
    expect(confidenceFor(0, 0, 0)).toBe(0);
    expect(confidenceFor(100, 100, 100)).toBe(100);
    expect(priorityFor(90, 90, 90)).toBeGreaterThan(priorityFor(40, 40, 40));
    expect(confidenceFor(90, 90, 90)).toBeGreaterThan(confidenceFor(40, 40, 40));
  });
});

describe('research extraction', () => {
  it('reads a publication date from common markup', () => {
    expect(
      extractPublishedDate('<html><head><meta property="article:published_time" content="2026-05-04T10:00:00Z"></head></html>'),
    ).toBe('2026-05-04T10:00:00Z');
    expect(extractPublishedDate('<time datetime="2026-03-02">March 2</time>')).toBe('2026-03-02');
    expect(extractPublishedDate('<p>Published on January 15, 2026</p>')).toBe('2026-01-15');
    expect(extractPublishedDate('<p>nothing here</p>')).toBeNull();
  });

  it('extracts job postings from a careers page', () => {
    const html = [
      '<ul>',
      '<li><a href="/jobs/sales-development-representative">Sales Development Representative</a> - Austin, TX</li>',
      '<li><a href="/jobs/account-executive">Account Executive</a> - Remote</li>',
      '<li><a href="/about">About us</a></li>',
      '</ul>',
    ].join('');
    const jobs = extractJobPostings(html, 'https://example.com/careers');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]!.title).toBe('Sales Development Representative');
    expect(jobs[0]!.url).toBe('https://example.com/jobs/sales-development-representative');
  });

  it('extracts article links from a blog index', () => {
    const html = [
      '<a href="/blog/2026-series-b-announcement">Acme raises a Series B to expand the team</a>',
      '<a href="/contact">Contact</a>',
    ].join('');
    const links = extractArticleLinks(html, 'https://example.com/blog', 'example.com');
    expect(links).toHaveLength(1);
    expect(links[0]!.url).toBe('https://example.com/blog/2026-series-b-announcement');
  });
});
