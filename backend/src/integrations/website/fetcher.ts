import * as cheerio from 'cheerio';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeDomain } from '../../utils/domain.js';

const log = logger.child('website');

export interface FetchedPage {
  url: string;
  status: number;
  html: string;
  text: string;
  title: string;
  metaDescription: string | null;
  links: { href: string; text: string }[];
  emails: string[];
  phones: string[];
  isTeamPage: boolean;
  isCareersPage: boolean;
}

const PATH_PRIORITY = [
  '/', '/about', '/about-us', '/company', '/company/about', '/team', '/about/team', '/leadership',
  '/people', '/our-team', '/management',
  // The legal pages carry the address of the company, which is the only place
  // many companies publish where they are based.
  '/privacy', '/privacy-policy', '/legal', '/legal-notice', '/terms', '/imprint',
  '/pricing', '/pricing-plans', '/plans', '/features',
  '/product', '/products', '/platform', '/solutions', '/services', '/contact', '/contact-us',
  '/careers', '/jobs', '/join-us', '/blog', '/news', '/press',
];

function pathScore(url: string): number {
  let pathname: string;
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    return 999;
  }
  const index = PATH_PRIORITY.findIndex((p) => p === pathname || (p !== '/' && pathname.startsWith(p)));
  if (index !== -1) return index;
  if (/\/(team|about|leadership|people|company|contact|careers|jobs|pricing|product)/.test(pathname)) return 50;
  return 999;
}

export function extractEmails(html: string): string[] {
  const out = new Set<string>();
  const mailto = /mailto:([^"'?>\s]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = mailto.exec(html)) !== null) out.add(m[1].toLowerCase());
  const plain = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/g;
  while ((m = plain.exec(html)) !== null) {
    const email = m[0].toLowerCase();
    if (!email.endsWith('.png') && !email.endsWith('.jpg') && !email.endsWith('.gif')) out.add(email);
  }
  return [...out];
}

export function extractPhones(html: string): string[] {
  const out = new Set<string>();
  const tel = /tel:\+?([0-9\-().\s]{7,20})/gi;
  let m: RegExpExecArray | null;
  while ((m = tel.exec(html)) !== null) out.add(m[1].trim());
  const plain = /\+?\d{1,3}[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
  while ((m = plain.exec(html)) !== null) {
    const phone = m[0].trim();
    if (phone.replace(/\D/g, '').length >= 9) out.add(phone);
  }
  return [...out];
}

export async function fetchPage(url: string, options: { cacheTtlMs?: number } = {}): Promise<FetchedPage | null> {
  try {
    const res = await httpRequest({
      provider: 'website',
      operation: 'page',
      url,
      timeoutMs: env.HTTP_TIMEOUT_MS,
      retries: 1,
      cacheTtlMs: options.cacheTtlMs ?? 12 * 60 * 60 * 1000,
      minDelayMs: env.CRAWL_DELAY_MS,
    });
    if (!res.ok) {
      log.debug('page fetch failed', { url, status: res.status });
      return null;
    }
    const html = res.body;
    const $ = cheerio.load(html);
    $('script, style, noscript').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim();
    const links: { href: string; text: string }[] = [];
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      try {
        links.push({ href: new URL(href, res.url || url).toString(), text: $(el).text().replace(/\s+/g, ' ').trim().slice(0, 120) });
      } catch {
        // ignore malformed hrefs
      }
    });
    const metaDescription = $('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || null;
    const pathname = (() => { try { return new URL(res.url || url).pathname.toLowerCase(); } catch { return ''; } })();
    return {
      url: res.url || url,
      status: res.status,
      html,
      text,
      title: $('title').first().text().trim(),
      metaDescription,
      links,
      emails: extractEmails(html),
      phones: extractPhones(html),
      isTeamPage: /\/(team|about|leadership|people|company|management)/.test(pathname),
      isCareersPage: /\/(careers|jobs|join|career)/.test(pathname),
    };
  } catch (err) {
    log.debug('page fetch error', { url, err: String(err) });
    return null;
  }
}

export interface CrawlResult {
  pages: FetchedPage[];
  robotsBlocked: boolean;
  fetched: number;
}

/** Crawl a small, prioritised set of public pages for one company website. */
export async function crawlCompanySite(
  domain: string,
  options: { maxPages?: number; deadlineAt?: number } = {},
): Promise<CrawlResult> {
  const maxPages = options.maxPages ?? env.ENRICHMENT_MAX_PAGES;
  // A job that runs out of time stops crawling. The pages it already has are
  // still used, so a company is enriched with less instead of not at all.
  const deadlineAt = options.deadlineAt ?? null;
  const root = 'https://' + domain;
  const pages: FetchedPage[] = [];
  let robotsBlocked = false;

  const home = await fetchPage(root, { cacheTtlMs: 12 * 60 * 60 * 1000 });
  if (!home) {
    const www = await fetchPage('https://www.' + domain, { cacheTtlMs: 12 * 60 * 60 * 1000 });
    if (!www) return { pages: [], robotsBlocked: true, fetched: 0 };
    pages.push(www);
  } else {
    pages.push(home);
  }

  const candidates = new Map<string, number>();
  for (const path of PATH_PRIORITY.slice(1)) {
    candidates.set(root + path, pathScore(root + path));
  }
  for (const link of pages[0].links) {
    if (normalizeDomain(link.href) !== domain) continue;
    const score = pathScore(link.href);
    if (score >= 999) continue;
    if (!candidates.has(link.href) || (candidates.get(link.href) ?? 999) > score) candidates.set(link.href, score);
  }

  const ordered = Array.from(candidates.entries())
    .sort((a, b) => a[1] - b[1])
    .map((entry) => entry[0]);

  for (const url of ordered) {
    if (pages.length >= maxPages) break;
    if (deadlineAt !== null && Date.now() >= deadlineAt) {
      log.info('the crawl stopped at the deadline of the job', { domain, pages: pages.length });
      break;
    }
    const page = await fetchPage(url);
    if (!page) continue;
    pages.push(page);
  }

  log.info('crawled company site', { domain, pages: pages.length });
  return { pages, robotsBlocked, fetched: pages.length };
}
