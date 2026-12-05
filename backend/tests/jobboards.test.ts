import { describe, expect, it } from 'vitest';
import {
  atsSlugFromLinks,
  cleanCompanyName,
  domainFromLinks,
  extractLinks,
  extractTitle,
  isAtsHost,
  isGenericHost,
  isPlausibleCompanyName,
  matchesCompanyLabel,
  parseHnJobRows,
  titleMentionsCompany,
  usCompatibility,
} from '../src/integrations/jobboards/parse.js';
import { isRevenueRole } from '../src/integrations/roles.js';
import { hiringCandidate } from '../src/modules/signals/detector.js';

describe('the job board parsers', () => {
  it('reads the company rows of a who is hiring comment', () => {
    const comment = 'Oscilar | VPE, Manager - AI Agents | Remote (US) | Apply: https://jobs.ashbyhq.com/oscilar';
    const rows = parseHnJobRows(comment);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.company).toBe('Oscilar');
    expect(rows[0]?.role).toBe('VPE, Manager - AI Agents');
    expect(rows[0]?.url).toBe('https://jobs.ashbyhq.com/oscilar');
  });

  it('reads the escaped links of a comment', () => {
    const comment = 'Nova Credit | Remote (US, Canada) | https:&#x2F;&#x2F;job-boards.greenhouse.io&#x2F;novacredit';
    const rows = parseHnJobRows(comment);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.company).toBe('Nova Credit');
    expect(rows[0]?.url).toBe('https://job-boards.greenhouse.io/novacredit');
  });

  it('keeps the name of the company and drops the note around it', () => {
    expect(cleanCompanyName('Enveritas (YC S18, non-profit)')).toBe('Enveritas');
    expect(cleanCompanyName('  * Grafana Labs ')).toBe('Grafana Labs');
    expect(isPlausibleCompanyName('https://acme.com')).toBe(false);
    expect(isPlausibleCompanyName('')).toBe(false);
  });

  it('takes the domain of the company from the links of its postings', () => {
    const links = [
      'https://docs.google.com/document/d/123/edit',
      'https://twitter.com/acme',
      'https://grafana.com/careers/',
      'https://grafana.com/about',
    ];
    const found = domainFromLinks('Grafana Labs', links);
    expect(found?.domain).toBe('grafana.com');
  });

  it('does not use a service of another company as the domain', () => {
    const links = ['https://assets.contentstack.io/assets/abc/logo.png', 'https://e-verify.gov/'];
    expect(domainFromLinks('Sermo', links)).toBeNull();
    expect(isGenericHost('docs.google.com')).toBe(true);
    expect(isGenericHost('grafana.com')).toBe(false);
  });

  it('reads the company slug of an applicant tracking system', () => {
    expect(atsSlugFromLinks(['https://jobs.ashbyhq.com/oscilar?utm_source=x'])).toBe('oscilar');
    expect(atsSlugFromLinks(['https://job-boards.greenhouse.io/novacredit'])).toBe('novacredit');
    expect(isAtsHost('boards.greenhouse.io')).toBe(true);
    expect(isAtsHost('grafana.com')).toBe(false);
  });

  it('knows when a label carries the name of the company', () => {
    expect(matchesCompanyLabel('grafana', 'Grafana Labs')).toBe(true);
    expect(matchesCompanyLabel('trmlabs', 'TRM Labs')).toBe(true);
    expect(matchesCompanyLabel('publicsquare', 'Sermo')).toBe(false);
  });

  it('reads the links of a posting', () => {
    const links = extractLinks('<p>Apply at <a href="https://acme.com/jobs">the jobs</a></p>');
    expect(links).toContain('https://acme.com/jobs');
  });

  it('knows whether a posting is open to the United States', () => {
    expect(usCompatibility('US Only')).toBe(true);
    expect(usCompatibility('Worldwide')).toBe(true);
    expect(usCompatibility('Remote (US, Canada)')).toBe(true);
    expect(usCompatibility('UK Only')).toBe(false);
    expect(usCompatibility('EMEA')).toBe(false);
    expect(usCompatibility(null)).toBeNull();
  });


  it('reads the company of a comment that writes its domain in the name', () => {
    expect(cleanCompanyName('Oscilar.com')).toBe('Oscilar');
    expect(cleanCompanyName('Nova Credit')).toBe('Nova Credit');
    const rows = parseHnJobRows(
      'Oscilar.com | VPE, Manager - AI Agents | REMOTE (US/Canada/Brazil/Poland/UK/India) Full-time AI Risk Decisioning platform apply at: https://jobs.ashbyhq.com/oscilar',
    );
    expect(rows[0]?.company).toBe('Oscilar');
    expect(rows[0]?.url).toBe('https://jobs.ashbyhq.com/oscilar');
    // The comment is one long line, so a field that runs on for a paragraph is
    // not a field: the place is part of that paragraph and stays unknown.
    expect(rows[0]?.role).toBe('VPE, Manager - AI Agents');
    expect(rows[0]?.location).toBeNull();
  });

  it('does not take the board for the company', () => {
    const links = ['https://jobicy.com/jobs/167482-otc-institutional-sales', 'https://jobicy.com/apply'];
    expect(domainFromLinks('BTSE', links)).toBeNull();
  });

  it('reads the domain of a company that has a subdomain', () => {
    expect(domainFromLinks('GitLab', ['https://about.gitlab.com/company/'])).toEqual({
      domain: 'gitlab.com',
      evidence: 'link of the posting: about.gitlab.com',
    });
  });

  it('confirms a domain by the title of its page', () => {
    const html = '<html><head><title>ClickHouse | Built for Data-Intensive Workloads</title></head></html>';
    const title = extractTitle(html);
    expect(title).toContain('ClickHouse');
    expect(titleMentionsCompany(title, 'ClickHouse')).toBe(true);
    expect(titleMentionsCompany(title, 'NielsenIQ')).toBe(false);
  });
});

describe('revenue roles', () => {
  it('names the roles that are revenue facing', () => {
    expect(isRevenueRole('Account Executive')).toBe(true);
    expect(isRevenueRole('Head of Growth Marketing')).toBe(true);
    expect(isRevenueRole('Senior Backend Engineer')).toBe(false);
    expect(isRevenueRole(null)).toBe(false);
  });

  it('turns one revenue role into a hiring signal', () => {
    const candidate = hiringCandidate(
      [{ title: 'Account Executive', url: 'https://acme.com/jobs/1', publishedAt: '2026-12-01T00:00:00.000Z' }],
      1,
    );
    expect(candidate?.signalType).toBe('hiring_sales_team');
    expect(candidate?.title).toBe('Hiring 1 sales or growth role');
    expect(candidate?.sourceUrl).toBe('https://acme.com/jobs/1');
  });

  it('turns two revenue roles into a hiring signal', () => {
    const candidate = hiringCandidate(
      [
        { title: 'Account Executive', url: 'https://acme.com/jobs/1', publishedAt: null },
        { title: 'Sales Development Representative', url: 'https://acme.com/jobs/2', publishedAt: null },
      ],
      2,
    );
    expect(candidate?.title).toBe('Hiring 2 sales or growth roles');
  });
});
