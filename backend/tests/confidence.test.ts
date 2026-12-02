import { describe, expect, it } from 'vitest';
import { computeConfidence, recencyFactor } from '../src/modules/verification/confidence.js';

describe('confidence scoring', () => {
  it('ranks an official website above a weak source', () => {
    const official = computeConfidence({ source: 'company_website', method: 'observed', retrievedAt: new Date() });
    const weak = computeConfidence({ source: 'predicted', method: 'predicted', retrievedAt: new Date() });
    expect(official.score).toBeGreaterThan(weak.score);
  });

  it('penalises predicted values', () => {
    const observed = computeConfidence({ source: 'apollo', method: 'observed', retrievedAt: new Date() });
    const predicted = computeConfidence({ source: 'apollo', method: 'predicted', retrievedAt: new Date() });
    expect(predicted.score).toBeLessThan(observed.score);
  });

  it('increases confidence when sources agree', () => {
    const single = computeConfidence({ source: 'wikipedia', method: 'observed', retrievedAt: new Date() });
    const corroborated = computeConfidence({ source: 'wikipedia', method: 'observed', retrievedAt: new Date(), agreeingSources: 3 });
    expect(corroborated.score).toBeGreaterThan(single.score);
    expect(corroborated.score).toBeLessThanOrEqual(100);
  });

  it('decays with age and marks stale records', () => {
    const old = computeConfidence({ source: 'company_website', method: 'observed', retrievedAt: new Date(Date.now() - 800 * 86_400_000) });
    expect(old.stale).toBe(true);
    expect(old.status).toBe('stale');
    expect(recencyFactor(800)).toBeLessThan(recencyFactor(5));
  });

  it('always returns a bounded score', () => {
    const extreme = computeConfidence({ source: 'manual', method: 'observed', retrievedAt: new Date(), agreeingSources: 20 });
    expect(extreme.score).toBeLessThanOrEqual(100);
    expect(extreme.score).toBeGreaterThanOrEqual(0);
  });
});
