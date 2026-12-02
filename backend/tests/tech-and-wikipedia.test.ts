import { describe, expect, it } from 'vitest';
import { articleMatchesCompany } from '../src/modules/enrichment/providers.js';
import { detectTechnologies } from '../src/integrations/tech/wappalyzer.js';
import { matchSignatures } from '../src/integrations/tech/signatures.js';
import { cleanWikiValue, parseEmployeeCount, parseInfobox, parseKeyPeople } from '../src/integrations/wikipedia/wikipedia.js';

describe('technology detection', () => {
  it('detects technologies from real markup patterns', () => {
    const html = [
      '<html><head>',
      '<script src="https://js.stripe.com/v3/"></script>',
      '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-1"></script>',
      '<link rel="stylesheet" href="https://cdn.shopify.com/s/files/x.css">',
      '</head><body></body></html>',
    ].join('');
    const detected = detectTechnologies({ url: 'https://acme.com', html });
    const names = detected.map((t) => t.name);
    expect(names).toContain('Stripe');
    expect(names).toContain('Google Tag Manager');
    expect(names).toContain('Shopify');
  });

  it('records evidence for each detection', () => {
    const detected = detectTechnologies({ url: 'https://acme.com', html: '<script src="https://js.stripe.com/v3/"></script>' });
    const stripe = detected.find((t) => t.name === 'Stripe');
    expect(stripe?.evidence.length).toBeGreaterThan(0);
    expect(stripe?.confidence).toBeGreaterThan(0);
  });

  it('falls back to signature rules', () => {
    const matches = matchSignatures('<html><body>Powered by HubSpot<script src="https://js.hs-scripts.com/x.js"></script></body></html>');
    expect(matches.map((m) => m.name)).toContain('HubSpot');
  });
});

describe('wikipedia parsing', () => {
  it('extracts infobox parameters', () => {
    const wikitext = [
      '{{Infobox company',
      '| name        = Acme',
      '| industry    = Software',
      '| website     = {{URL|https://acme.com}}',
      '| num_employees = 250 (2024)',
      '| location    = San Francisco, California, U.S.',
      '| key_people  = [[Jane Doe]] (CEO), [[John Roe]] (CTO)',
      '}}',
    ].join('\n');
    const infobox = parseInfobox(wikitext);
    expect(infobox.name).toBe('Acme');
    expect(infobox.industry).toBe('Software');
    expect(infobox.website).toBe('https://acme.com');
    expect(infobox.num_employees).toContain('250');
  });

  it('parses key people with their roles', () => {
    const people = parseKeyPeople('[[Jane Doe]] (CEO), [[John Roe]] (CTO)');
    expect(people).toHaveLength(2);
    expect(people[0]?.fullName).toBe('Jane Doe');
    expect(people[0]?.jobTitle).toBe('CEO');
  });

  it('strips wiki markup', () => {
    expect(cleanWikiValue("[[Acme|Acme Inc.]]")).toBe('Acme Inc.');
    expect(cleanWikiValue('{{URL|https://acme.com}}')).toBe('https://acme.com');
  });

  it('reads the employee count without the year that qualifies it', () => {
    // "~218 (2026)" is 218 employees. Stripping every non digit instead
    // produced 2182026, which was stored as the employee count.
    expect(parseEmployeeCount('~218 (2026)')).toBe(218);
    expect(parseEmployeeCount('250 (2024)')).toBe(250);
    expect(parseEmployeeCount('1,200')).toBe(1200);
    expect(parseEmployeeCount('unknown')).toBeNull();
    expect(parseEmployeeCount(undefined)).toBeNull();
  });

  it('rejects a wikipedia article that describes a different company', () => {
    // Customer.io rebranded to Tomorrow.io, so the encyclopedia search for
    // "Customer.Io company" returns the weather company. Adopting its
    // infobox put 2.18 million employees and the wrong industry on the record.
    const tomorrow = { name: 'Tomorrow.io', website: 'tomorrow.io', industry: 'Weather forecasting' };
    const customerIo = { name: 'Customer.Io', domain: 'customer.io' };
    expect(articleMatchesCompany('Tomorrow.io', tomorrow, customerIo)).toBe(false);

    const acme = { name: 'Acme', website: 'https://acme.com', industry: 'Software' };
    expect(articleMatchesCompany('Acme', acme, { name: 'Acme', domain: 'acme.com' })).toBe(true);
    expect(articleMatchesCompany('Acme', acme, { name: 'Acme Inc', domain: 'www.acme.com' })).toBe(true);

    // Without a domain to compare, the names have to match.
    expect(articleMatchesCompany('Acme', acme, { name: 'Acme', domain: null })).toBe(true);
    expect(articleMatchesCompany('Acme', acme, { name: 'Globex', domain: null })).toBe(false);
  });
});
