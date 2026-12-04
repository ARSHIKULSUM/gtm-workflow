import { describe, expect, it } from 'vitest';
import { cleanWebsiteUrl, domainFromWebsite } from '../src/utils/domain.js';
import { cleanUrl, extractLinks } from '../src/integrations/jobboards/parse.js';

describe('the website of a company', () => {
  it('keeps the first real link of a value', () => {
    expect(cleanWebsiteUrl('https://www.accusoft.com')).toBe('https://www.accusoft.com');
    expect(cleanWebsiteUrl('[http://www.accusoft.com')).toBe('http://www.accusoft.com');
    expect(cleanWebsiteUrl('avid.com avidder.com')).toBe('https://avid.com');
    expect(cleanWebsiteUrl('https://acme.com/careers')).toBe('https://acme.com/careers');
    expect(cleanWebsiteUrl(null)).toBeNull();
    expect(cleanWebsiteUrl('')).toBeNull();
  });

  it('does not store a domain that is not a host', () => {
    expect(domainFromWebsite('https://www.acme.com/careers')).toBe('acme.com');
    expect(domainFromWebsite('acme.com')).toBe('acme.com');
    expect(domainFromWebsite('not a domain')).toBeNull();
    expect(domainFromWebsite('https://')).toBeNull();
  });
});

describe('the links of a posting', () => {
  it('cuts the characters of the sentence from a link', () => {
    expect(cleanUrl('https://acme.com.')).toBe('https://acme.com');
    expect(cleanUrl('https://acme.com-')).toBe('https://acme.com');
  });

  it('does not join two blocks of a page into one word', () => {
    const links = extractLinks('<p>https://bikky.com</p><p>what we do</p>');
    expect(links).toContain('https://bikky.com');
    expect(links).not.toContain('https://bikky.comwhat');
  });
});
