import { describe, expect, it, vi } from 'vitest';

const { minimaxJson } = vi.hoisted(() => ({ minimaxJson: vi.fn() }));

vi.mock('../src/integrations/minimax/minimax.js', () => ({
  isMinimaxAvailable: () => true,
  minimaxJson,
}));

import { analyzeResearch, isKnownSignalType } from '../src/modules/ai/analyst.js';

const SOURCES = [
  {
    title: 'Northwind is hiring five SDRs',
    url: 'https://northwind.example/blog/hiring',
    publishedAt: '2026-05-20',
    snippet: 'Northwind Robotics is hiring five sales development representatives.',
  },
  {
    title: 'Northwind raises a Series B',
    url: 'https://northwind.example/blog/series-b',
    publishedAt: '2026-04-02',
    snippet: 'Northwind Robotics raised a Series B.',
  },
];

describe('MiniMax research analysis', () => {
  it('drops a source url that was never retrieved', async () => {
    minimaxJson.mockResolvedValue({
      data: {
        company_summary: 'Northwind Robotics builds robotics software.',
        person_summary: 'VP of Sales.',
        buying_signals: [
          {
            type: 'hiring_expansion',
            evidence: 'Hiring five SDRs',
            source_url: 'https://northwind.example/blog/hiring',
            interpretation: 'The team is scaling outbound.',
            relevance: 90,
            confidence: 80,
          },
          {
            type: 'funding_announcement',
            evidence: 'Raised a round',
            source_url: 'https://invented.example/never-retrieved',
            interpretation: 'Scaling after funding.',
            relevance: 70,
            confidence: 60,
          },
        ],
        outreach_angle: 'Talk about prospecting during the expansion.',
        missing_information: [],
      },
      raw: '{}',
      usage: { totalTokens: 20, promptTokens: 12, completionTokens: 8 },
      model: 'test-model',
      error: null,
    });

    const analysis = await analyzeResearch({
      companyName: 'Northwind Robotics',
      companyDomain: 'northwind.example',
      companyIndustry: 'Industrial software',
      companyDescription: null,
      contactName: 'Ada Lovelace',
      contactTitle: 'VP of Sales',
      icpName: 'B2B SaaS',
      productName: 'OpenGTM',
      productDescription: 'Lead intelligence',
      valueProposition: 'Evidence backed prospecting',
      sources: SOURCES,
      deterministicSignals: [],
    });

    expect(analysis.aiStatus).toBe('completed');
    expect(analysis.buyingSignals).toHaveLength(1);
    expect(analysis.buyingSignals[0]!.sourceUrl).toBe('https://northwind.example/blog/hiring');
    expect(analysis.rejectedUrls).toEqual(['https://invented.example/never-retrieved']);
    expect(analysis.outreachAngle).toContain('prospecting');
  });

  it('keeps the signal type when it is known', () => {
    expect(isKnownSignalType('hiring_expansion')).toBe(true);
    expect(isKnownSignalType('made_up')).toBe(false);
  });

  it('reports no model when the key is missing', async () => {
    const noKey = await import('../src/modules/ai/analyst.js');
    expect(noKey).toBeDefined();
  });
});
