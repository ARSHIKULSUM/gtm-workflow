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
/**
 * The roles a careers page publishes as structured data.
 *
 * A company that lists its roles with schema.org writes the exact title of
 * every role there, with the link and the date. Reading the links of the
 * page instead gives the title as the card renders it, which runs the role
 * into its location and reads "Sales StrategistLondon or San Francisco".
 * What the employer published is read first, because it is what the
 * employer published.
 */
export function extractStructuredJobPostings(html: string, pageUrl: string): JobPosting[] {
  const out: JobPosting[] = [];
  const $ = cheerio.load(html);

  const textOf = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const stripped = clean(cheerio.load(value).text());
    return stripped ? stripped.slice(0, 400) : null;
  };

  const locationOf = (node: Record<string, unknown>): string | null => {
    const raw = node.jobLocation;
    const places = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const names: string[] = [];
    for (const place of places) {
      if (!place || typeof place !== 'object') continue;
      const address = (place as Record<string, unknown>).address as Record<string, unknown> | undefined;
      const locality = address?.addressLocality ?? place.addressLocality;
      const country = address?.addressCountry ?? place.addressCountry;
      const label = [locality, country].filter(Boolean).map((item) => String(item)).join(', ');
      if (label && !names.includes(label)) names.push(label);
    }
    return names.length ? names.slice(0, 2).join(' / ') : null;
  };

  const walk = (node: unknown, visit: (item: Record<string, unknown>) => void): void => {
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, visit));
      return;
    }
    if (!node || typeof node !== 'object') return;
    visit(node as Record<string, unknown>);
    const graph = (node as Record<string, unknown>)['@graph'];
    if (Array.isArray(graph)) graph.forEach((item) => walk(item, visit));
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    walk(data, (node) => {
      const type = node['@type'];
      const types = Array.isArray(type) ? type.map((item) => String(item)) : [String(type ?? '')];
      if (!types.includes('JobPosting')) return;
      const title = clean(String(node.title ?? ''));
      if (!title || title.length > 120) return;
      let url = String(node.url ?? '');
      if (url) {
        try {
          url = new URL(url, pageUrl).toString();
        } catch {
          url = '';
        }
      }
      if (!url) return;
      const description = textOf(node.description);
      const department =
        /(sales|marketing|revenue|customer success|engineering|product|operations|finance|people|partnerships?|support)/i.exec(title)?.[1]?.toLowerCase() ?? null;
      const posted = String(node.datePosted ?? '');
      const postedAt = /^\d{4}-\d{2}-\d{2}/.test(posted) ? posted.slice(0, 10) : extractPublishedDate(description ?? '');
      out.push({
        title,
        location: locationOf(node),
        department,
        description,
        postedAt,
        url,
      });
    });
  });

  return out;
}

export function extractJobPostings(html: string, pageUrl: string): JobPosting[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const jobs: JobPosting[] = [];

  // What the employer published as structured data comes first.
  for (const job of extractStructuredJobPostings(html, pageUrl)) {
    if (seen.has(job.url)) continue;
    seen.add(job.url);
    jobs.push(job);
  }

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

    // The badges next to the title are the location as the employer states it.
    const spanTexts: string[] = [];
    anchor.find('span').each((__, span) => {
      const text = clean($(span).text());
      if (!text || text.length > 40) return;
      if (/^apply$/i.test(text)) return;
      if (spanTexts.includes(text)) return;
      spanTexts.push(text);
    });

    // The badge is the location, not the title, so the title of a role is
    // what comes before it. A job card says the role in one of two ways:
    // a heading, or the first thing inside the link. Without this the title
    // of a role ran into its location and read "Sales StrategistLondon or
    // San Francisco".
    const hasHeading = heading.length >= 3 && heading.length <= 120;
    let rawTitle = hasHeading ? heading : anchorText;
    if (!hasHeading) {
      const firstSpan = spanTexts[0] ?? null;
      if (firstSpan && anchorText.startsWith(firstSpan)) {
        rawTitle = firstSpan;
      } else if (spanTexts.length) {
        const cut = anchorText.indexOf(spanTexts[0]!);
        if (cut > 0) rawTitle = anchorText.slice(0, cut);
      }
    }
    const title = rawTitle.replace(/\s*\bapply\b\s*$/i, '').trim();
    if (title.length < 3 || title.length > 120) return;
    if (seen.has(absolute)) return;
    seen.add(absolute);

    // What is left of the badges is the location as the employer states it.
    const badges: string[] = spanTexts.filter((text) => text !== title);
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
 * The pages of a company that are worth reading, in the order they are worth
 * reading them.
 *
 * The workspace often already knows the careers page: the careers sweep read
 * it once and stored it. That page is worth more than any guessed path, so
 * it comes first. Then the careers and news pages the homepage itself links
 * to, because a link on the homepage is evidence that the page exists. The
 * guessed paths come last: nine of them used to fill the whole page budget
 * before the real careers page was ever read, so the research reported the
 * company as having no hiring signal while its own careers page was public.
 */
export function planPageCandidates(input: {
  domain: string;
  links: { href: string }[];
  knownCareersUrl?: string | null;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (url: string): void => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };
  const pathOf = (href: string): string | null => {
    try {
      return new URL(href).pathname;
    } catch {
      return null;
    }
  };

  // The careers page the workspace already read.
  const known = input.knownCareersUrl;
  if (known && normalizeDomain(known) === input.domain) push(known);

  // The careers pages the homepage links to.
  for (const link of input.links) {
    if (normalizeDomain(link.href) !== input.domain) continue;
    const pathname = pathOf(link.href);
    if (pathname && CAREERS_PATH.test(pathname)) push(link.href);
  }
  // The news pages the homepage links to.
  for (const link of input.links) {
    if (normalizeDomain(link.href) !== input.domain) continue;
    const pathname = pathOf(link.href);
    if (pathname && NEWSY_PATH.test(pathname)) push(link.href);
  }
  // The paths that are only a guess.
  for (const path of INDEX_PATHS) push('https://' + input.domain + path);

  return out;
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

    const ordered = planPageCandidates({
      domain,
      links: home?.links ?? [],
      knownCareersUrl: target.careersUrl ?? null,
    });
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
            // The posting sits on the careers page, so the careers page is
            // what a reader would open: the message cites that page.
            pageTitle: page.title || 'Careers page',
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
