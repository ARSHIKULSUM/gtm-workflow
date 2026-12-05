import { describe, expect, it } from 'vitest';
import { classifySaaS } from '../src/modules/classification/saas.js';

describe('the SaaS classifier', () => {
  it('confirms a company that says it sells software as a service', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      industry: 'Software',
      subIndustry: 'SaaS',
      description: 'A cloud-based CRM with monthly subscriptions for sales teams.',
    });
    expect(verdict.confidence).toBe('confirmed');
    expect(verdict.isSaas).toBe(true);
  });

  it('calls a software platform a SaaS company', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      industry: 'Software',
      description: 'A project management software platform for teams.',
    });
    expect(verdict.isSaas).toBe(true);
    expect(verdict.confidence).toBe('likely');
  });

  it('leaves out a software development agency', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      industry: 'Marketing agency',
      description: 'A software development agency that builds custom websites for clients.',
    });
    expect(verdict.isSaas).toBe(false);
    expect(verdict.confidence).toBe('not_saas');
  });

  it('leaves out an IT consulting company', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      industry: 'Information technology & services',
      description: 'An IT consulting company that advises companies on their stack.',
    });
    expect(verdict.isSaas).toBe(false);
    expect(verdict.confidence).toBe('not_saas');
  });

  it('asks a person to look when the company only says it builds with software', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      description: 'We build an app that connects teams to their tools.',
    });
    expect(verdict.isSaas).toBe(false);
    expect(verdict.confidence).toBe('needs_review');
  });

  it('asks a person to look when nothing is known about the company', () => {
    const verdict = classifySaaS({ name: 'Acme' });
    expect(verdict.confidence).toBe('needs_review');
  });

  it('says a company of software and a subscription is a SaaS company', () => {
    const verdict = classifySaaS({
      name: 'Acme',
      description: 'Our platform is sold as a subscription to enterprise teams.',
    });
    expect(verdict.isSaas).toBe(true);
    expect(verdict.confidence).toBe('likely');
  });
});
