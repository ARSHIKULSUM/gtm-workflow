import { describe, expect, it } from 'vitest';
import { detectSignals, relevanceFor } from '../src/modules/signals/detector.js';
import type { ResearchSourceItem } from '../src/integrations/research/types.js';

const CONTEXT = {
  targetDepartments: ['sales', 'revenue', 'growth'],
  targetTitles: ['VP of Sales'],
  targetTechnologies: [],
  detectedTechnologies: [],
};

function job(title: string): ResearchSourceItem {
  return {
    provider: 'company_website',
    sourceType: 'job',
    title,
    url: 'https://example.com/jobs/1',
    publishedAt: null,
    snippet: '',
    relevance: 0.5,
    isPersonLevel: false,
  };
}

const TECH_NEWS: ResearchSourceItem = {
  provider: 'company_website',
  sourceType: 'news',
  title: 'A new stack',
  url: 'https://example.com/news/1',
  publishedAt: null,
  snippet: 'the company adopts a new stack',
  relevance: 0.5,
  isPersonLevel: false,
};

describe('a company with one open revenue role', () => {
  it('is a hiring signal', () => {
    const signals = detectSignals([job('Senior Account Executive - Federal')], CONTEXT);
    const hiring = signals.find((signal) => signal.signalType === 'hiring_sales_team');
    expect(hiring).toBeDefined();
    expect(hiring?.title).toContain('Hiring 1');
    expect(hiring?.evidence).toContain('Senior Account Executive');
  });

  it('is more relevant than a technology mention for a revenue profile', () => {
    const signals = detectSignals([job('Senior Account Executive - Federal'), TECH_NEWS], CONTEXT);
    const hiring = signals.find((signal) => signal.signalType === 'hiring_sales_team');
    const tech = signals.find((signal) => signal.signalType === 'technology_adoption');
    expect(hiring).toBeDefined();
    expect(tech).toBeDefined();
    expect(relevanceFor(hiring!, CONTEXT)).toBe(90);
    expect(relevanceFor(tech!, CONTEXT)).toBeLessThan(90);
  });

  it('does not call an engineering role a revenue hiring signal', () => {
    const signals = detectSignals([job('Staff Full Stack Engineer')], CONTEXT);
    expect(signals.some((signal) => signal.signalType === 'hiring_sales_team')).toBe(false);
  });
});
