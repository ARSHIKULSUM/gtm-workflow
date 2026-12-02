import { describe, expect, it } from 'vitest';
import { normalizeCompanyName, normalizePersonName, splitFullName, extractJson } from '../src/utils/text.js';
import { normalizeDomain, domainFromEmail, isValidDomain } from '../src/utils/domain.js';
import { inferEmailPatterns, isDisposableDomain, isRoleEmail, isValidEmailSyntax } from '../src/utils/email.js';
import { classifyPhone, normalizePhone } from '../src/utils/phone.js';

describe('company name normalisation', () => {
  it('strips legal suffixes so the same company matches', () => {
    expect(normalizeCompanyName('Acme Inc.')).toBe(normalizeCompanyName('Acme'));
    expect(normalizeCompanyName('Acme, LLC')).toBe(normalizeCompanyName('Acme'));
    expect(normalizeCompanyName('Acme Technologies GmbH')).toBe(normalizeCompanyName('Acme Technologies'));
  });

  it('keeps distinct companies apart', () => {
    expect(normalizeCompanyName('Acme')).not.toBe(normalizeCompanyName('Acme Labs'));
    expect(normalizeCompanyName('Acme')).not.toBe(normalizeCompanyName('Beta'));
  });
});

describe('person name normalisation', () => {
  it('removes honorifics and punctuation', () => {
    expect(normalizePersonName('Dr. Jane Doe')).toBe('jane doe');
    expect(normalizePersonName("O'Brien, Ann")).toBe("o'brien ann");
  });

  it('splits full names', () => {
    expect(splitFullName('Jane Doe')).toEqual({ firstName: 'Jane', lastName: 'Doe' });
    expect(splitFullName('Jane')).toEqual({ firstName: 'Jane', lastName: '' });
  });
});

describe('domain normalisation', () => {
  it('reduces URLs to a registrable host', () => {
    expect(normalizeDomain('https://www.Acme.com/pricing?x=1')).toBe('acme.com');
    expect(normalizeDomain('acme.com')).toBe('acme.com');
    expect(domainFromEmail('john@Mail.acme.co.uk')).toBe('mail.acme.co.uk');
  });

  it('validates domain shape', () => {
    expect(isValidDomain('acme.com')).toBe(true);
    expect(isValidDomain('not a domain')).toBe(false);
  });
});

describe('email checks', () => {
  it('validates syntax', () => {
    expect(isValidEmailSyntax('john.doe@acme.com')).toBe(true);
    expect(isValidEmailSyntax('john@@acme.com')).toBe(false);
    expect(isValidEmailSyntax('john.doe@acme')).toBe(false);
  });

  it('detects role-based addresses', () => {
    expect(isRoleEmail('info@acme.com')).toBe(true);
    expect(isRoleEmail('sales-us@acme.com')).toBe(true);
    expect(isRoleEmail('john.doe@acme.com')).toBe(false);
  });

  it('detects disposable domains', () => {
    expect(isDisposableDomain('mailinator.com')).toBe(true);
    expect(isDisposableDomain('mail.mailinator.com')).toBe(true);
    expect(isDisposableDomain('acme.com')).toBe(false);
  });

  it('infers candidate mailbox patterns without asserting them', () => {
    const patterns = inferEmailPatterns('John', 'Smith', 'acme.com');
    expect(patterns).toContain('john.smith@acme.com');
    expect(patterns).toContain('jsmith@acme.com');
    expect(patterns.every((p) => p.endsWith('@acme.com'))).toBe(true);
  });
});

describe('phone handling', () => {
  it('normalises US numbers', () => {
    const result = normalizePhone('(415) 555-0132', 'United States');
    expect(result?.e164).toBe('+14155550132');
  });

  it('rejects implausible numbers', () => {
    expect(normalizePhone('123')).toBeNull();
  });

  it('classifies toll free numbers', () => {
    expect(classifyPhone('+18005551212')).toBe('toll_free');
  });
});

describe('json extraction from model output', () => {
  it('parses fenced json', () => {
    const parsed = extractJson<{ a: number }>('```json\n{"a": 1}\n```');
    expect(parsed).toEqual({ a: 1 });
  });

  it('parses json wrapped in prose', () => {
    const parsed = extractJson<{ a: number }>('Here you go: {"a": 2} - done');
    expect(parsed).toEqual({ a: 2 });
  });

  it('returns null for unusable output instead of inventing data', () => {
    expect(extractJson('no json here')).toBeNull();
  });
});
