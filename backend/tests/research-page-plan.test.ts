import { describe, expect, it } from 'vitest';
import { planPageCandidates } from '../src/integrations/research/website.js';

describe('the pages the research reads, in order', () => {
  it('reads the careers page the workspace already knows before anything else', () => {
    const plan = planPageCandidates({
      domain: 'mattermost.com',
      links: [],
      knownCareersUrl: 'https://mattermost.com/company/careers/',
    });
    expect(plan[0]).toBe('https://mattermost.com/company/careers/');
  });

  it('reads a careers page the homepage links to before the guessed paths', () => {
    const plan = planPageCandidates({
      domain: 'example.com',
      links: [{ href: 'https://example.com/blog' }, { href: 'https://example.com/careers' }],
    });
    expect(plan.indexOf('https://example.com/careers')).toBeLessThan(plan.indexOf('https://example.com/blog'));
    expect(plan.indexOf('https://example.com/blog')).toBeLessThan(plan.indexOf('https://example.com/news'));
  });

  it('keeps the guessed paths inside the budget instead of filling it first', () => {
    const plan = planPageCandidates({ domain: 'example.com', links: [] });
    expect(plan[0]).toBe('https://example.com/blog');
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.indexOf('https://example.com/careers')).toBeGreaterThan(0);
  });

  it('leaves a careers page of another company alone', () => {
    const plan = planPageCandidates({
      domain: 'example.com',
      links: [],
      knownCareersUrl: 'https://other.com/careers',
    });
    expect(plan).not.toContain('https://other.com/careers');
  });

  it('never repeats a page', () => {
    const plan = planPageCandidates({
      domain: 'example.com',
      links: [{ href: 'https://example.com/careers' }, { href: 'https://example.com/careers' }],
      knownCareersUrl: 'https://example.com/careers',
    });
    expect(new Set(plan).size).toBe(plan.length);
  });
});
