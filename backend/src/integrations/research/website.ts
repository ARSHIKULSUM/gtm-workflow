import * as cheerio from 'cheerio';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { fetchPage, type FetchedPage } from '../website/fetcher.js';
import { normalizeDomain } from '../../utils/domain.js';
import type { JobPosting, ResearchOptions, ResearchProvider, ResearchSourceItem, ResearchTarget } from './types.js';

const log = logger.child('research-website');

const INDEX_PATHS = ['/blog', '/news', '/newsroom', '/press', '/media', '/resources', '/careers', '/jobs', '/join-us'];
const NEWSY_PATH = /\/(blog|news|newsroom|press|media|insights|updates|announcements)(\/|$)/i;
const CAREERS_PATH = /\/(careers|jobs|job|join|openings|positions|vacancies)(\/|$)/i;
const JOB_LINK = /\/(job|jobs|career|careers|position|opening|vacancy|apply)(\/|\?|$)/i;

const MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

/** Pull a publication date out of markup, if the page exposes one. */
export function extractPublishedDate(html: string): string | null {
  const meta = html.match(/<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i);
  if (meta?.[1]) return meta[1].trim();
  const meta2 = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:published_time["']/i);
  if (meta2?.[1]) return meta2[1].trim();
  const jsonLd = html.match(/"datePublished"\s*:\s*"([^"]+)"/i);
  if (jsonLd?.[1]) return jsonLd[1].trim();
  const time = html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  if (time?.[1]) return time[1].trim();
  const iso = html.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso?.[1]) return iso[1];
  const long = html.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})/i);
  if (long) {
    const month = MONTHS[(long[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      const day = Number(long[2]);
      const year = Number(long[3]);
      if (Number.isFinite(day) && Number.isFinite(year)) {
        return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
      }
    }
  }
  return null;
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** First readable paragraphs of an article page. */
export function extractArticleSnippets(html: string, limit = 2): string[] {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer, header, form').remove();
  const candidates = $('article p, main p, .post p, .entry-content p, p');
  const out: string[] = [];
  candidates.each((_, el) => {
    if (out.length >= limit) return;
    const text = clean($(el).text());
    if (text.length < 60) return;
    if (out.includes(text)) return;
    out.push(text.slice(0, 420));
  });
  return out;
}

/**
 * Job postings published on a careers page.
 * Only what the page actually states is captured - nothing is inferred.
 */
export function extractJobPostings(html: string, pageUrl: string): JobPosting[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const jobs: JobPosting[] = [];

  $('a[href]').each((_, el) => {
    const anchor = $(el);
    const href = anchor.attr('href');
    if (!href) return;
    let absolute: string;
    try {
      absolute = new URL(href, pageUrl).toString();
    } catch {
      return;
    }
    if (!JOB_LINK.test(absolute)) return;

    // A job link usually holds the title, the location badges and an apply
    // label. The title is the heading inside the link, everything after it is
    // page furniture, so the heading is preferred over the whole link text.
    const heading = clean(anchor.find('h1, h2, h3, h4, h5, h6').first().text());
    const anchorText = clean(anchor.text());
    const rawTitle = heading.length >= 3 && heading.length <= 120 ? heading : anchorText;
    const title = rawTitle.replace(/\s*\bapply\b\s*$/i, '').trim();
    if (title.length < 3 || title.length > 120) return;
    if (seen.has(absolute)) return;
    seen.add(absolute);

    // The badges next to the title are the location as the employer states it.
    const badges: string[] = [];
    anchor.find('span').each((__, span) => {
      const text = clean($(span).text());
      if (!text || text.length > 40) return;
      if (/^apply$/i.test(text)) return;
      if (badges.includes(text)) return;
      badges.push(text);
    });
    const location = badges.length ? badges.slice(0, 2).join(', ') : null;

    const department =
      /(sales|marketing|revenue|customer success|engineering|product|operations|finance|people|partnerships?|support)/i.exec(
        title + ' ' + badges.join(' '),
      )?.[1] ?? null;

    const container = anchor.closest('li, article, div, tr');
    const context = clean(container.text()).slice(0, 400);

    // The card text repeats the title and the badges, which have their own
    // columns, so they are removed from the description.
    let description = context;
    for (const part of [title, ...badges]) {
      if (!part) continue;
      description = description.split(part).join(' ').replace(/\s+/g, ' ').trim();
    }

    jobs.push({
      title,
      location: location ? clean(location) : null,
      department: department ? department.toLowerCase() : null,
      description: description.length > 40 ? description.slice(0, 300) : null,
      postedAt: extractPublishedDate(context),
      url: absolute,
    });
  });

  return jobs;
}

/** Article links published on a blog or news index page. */
export function extractArticleLinks(html: string, pageUrl: string, domain: string): { title: string; url: string }[] {
  const $ = cheerio.load(html);
  const out: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    let absolute: string;
    try {
      absolute = new URL(href, pageUrl).toString();
    } catch {
      return;
    }
    if (normalizeDomain(absolute) !== domain) return;
    const title = clean($(el).text());
    if (title.length < 15 || title.length > 160) return;
    const pathname = new URL(absolute).pathname;
    // An article link is either a dated path or a deeper slug below an index page.
    const dated = /\/20\d{2}(\/|-\d{2})/.test(pathname);
    const deep = pathname.split('/').filter(Boolean).length >= 2;
    if (!dated && !deep) return;
    if (/(contact|about|careers?|jobs?|pricing|login|signup|privacy|terms|features?|support|security|integrations?)$/i.test(pathname)) return;
    if (seen.has(absolute)) return;
    seen.add(absolute);
    out.push({ title, url: absolute });
  });
  return out;
}

function scoreFor(sourceType: string, title: string, snippet: string): number {
  const text = (title + ' ' + snippet).toLowerCase();
  let score = 0.35;
  if (sourceType === 'news' || sourceType === 'blog') score = 0.55;
  if (sourceType === 'job' || sourceType === 'careers') score = 0.5;
  if (/\b(funding|raised|series [abc]|hiring|expanding|partnership|launch|appointed|joins)\b/.test(text)) score += 0.2;
  if (/\b(about|careers|contact|privacy|terms|login|sign up)\b/.test(text)) score -= 0.25;
  return Math.max(0, Math.min(1, score));
}

/**
 * Research provider that works with the company's own public website.
 * It is always available: no key, no quota, and it respects robots.txt.
 */
export class WebsiteResearchProvider implements ResearchProvider {
  readonly name = 'company_website';
  readonly configured = true;
  readonly requiresKey = null;
  readonly note = 'company website, blog, newsroom and careers pages - free, no key';

  async collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]> {
    const domain = target.domain ?? (target.website ? normalizeDomain(target.website) : null);
    if (!domain) return [];
    const items: ResearchSourceItem[] = [];
    const pagesFetched: FetchedPage[] = [];

    const home = await fetchPage('https://' + domain, { cacheTtlMs: 12 * 60 * 60 * 1000 });
    if (home) pagesFetched.push(home);

    const candidates = new Map<string, number>();
    for (const path of INDEX_PATHS) candidates.set('https://' + domain + path, 10);
    for (const link of home?.links ?? []) {
      if (normalizeDomain(link.href) !== domain) continue;
      const pathname = new URL(link.href).pathname;
      if (NEWSY_PATH.test(pathname) || CAREERS_PATH.test(pathname)) candidates.set(link.href, 20);
    }

    const ordered = [...candidates.entries()].sort((a, b) => a[1] - b[1]).map((entry) => entry[0]);
    for (const url of ordered) {
      if (pagesFetched.length >= options.maxPages) break;
      const page = await fetchPage(url, { cacheTtlMs: 12 * 60 * 60 * 1000 });
      if (page) pagesFetched.push(page);
    }

    for (const page of pagesFetched) {
      const pathname = new URL(page.url).pathname;
      const publishedAt = extractPublishedDate(page.html);

      if (CAREERS_PATH.test(pathname)) {
        items.push({
          provider: this.name,
          sourceType: 'careers',
          title: page.title || 'Careers page',
          url: page.url,
          publishedAt,
          snippet: clean(page.text).slice(0, 400),
          relevance: scoreFor('careers', page.title, page.text),
          isPersonLevel: false,
        });
        for (const job of extractJobPostings(page.html, page.url)) {
          items.push({
            provider: this.name,
            sourceType: 'job',
            title: job.title,
            url: job.url,
            publishedAt: job.postedAt,
            snippet: job.description,
            relevance: scoreFor('job', job.title, job.description ?? ''),
            isPersonLevel: false,
          });
        }
        continue;
      }

      if (NEWSY_PATH.test(pathname)) {
        items.push({
          provider: this.name,
          sourceType: 'blog',
          title: page.title || 'News',
          url: page.url,
          publishedAt,
          snippet: clean(page.text).slice(0, 400),
          relevance: scoreFor('blog', page.title, page.text),
          isPersonLevel: false,
        });
        continue;
      }

      if (options.includePerson && target.contactName) {
        const name = target.contactName.toLowerCase();
        if (name.length > 3 && page.text.toLowerCase().includes(name)) {
          items.push({
            provider: this.name,
            sourceType: 'profile',
            title: target.contactName + (target.contactTitle ? ' - ' + target.contactTitle : ''),
            url: page.url,
            publishedAt,
            snippet: extractArticleSnippets(page.html, 1)[0] ?? clean(page.text).slice(0, 400),
            relevance: 0.6,
            isPersonLevel: true,
          });
        }
      } else if (page.url !== 'https://' + domain) {
        // Any other public page of the company is still a source of company context.
        items.push({
          provider: this.name,
          sourceType: 'web',
          title: page.title || null,
          url: page.url,
          publishedAt,
          snippet: clean(page.text).slice(0, 400),
          relevance: scoreFor('web', page.title, page.text),
          isPersonLevel: false,
        });
      }
    }

    // Article pages that were linked from an index page give the real signal material.
    const articleCandidates: { title: string; url: string }[] = [];
    for (const page of pagesFetched) {
      if (!NEWSY_PATH.test(new URL(page.url).pathname)) continue;
      articleCandidates.push(...extractArticleLinks(page.html, page.url, domain));
    }
    let fetched = 0;
    for (const article of articleCandidates) {
      if (items.length >= options.maxItems) break;
      if (fetched >= Math.max(2, Math.floor(options.maxPages / 2))) break;
      if (items.some((item) => item.url === article.url)) continue;
      const page = await fetchPage(article.url, { cacheTtlMs: 12 * 60 * 60 * 1000 });
      if (!page) continue;
      fetched += 1;
      const snippets = extractArticleSnippets(page.html, 2);
      items.push({
        provider: this.name,
        sourceType: 'news',
        title: page.title || article.title,
        url: page.url,
        publishedAt: extractPublishedDate(page.html),
        snippet: snippets.join(' ').slice(0, 600) || null,
        relevance: scoreFor('news', page.title, snippets.join(' ')),
        isPersonLevel: false,
      });
    }

    log.info('website research finished', { domain, pages: pagesFetched.length, items: items.length });
    return items.slice(0, options.maxItems);
  }
}
