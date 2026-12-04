import * as cheerio from 'cheerio';
import { registrableDomain } from '../../utils/domain.js';

/**
 * Hosts that never belong to the company of a posting.
 *
 * A posting links to job boards, social networks and document services. Those
 * links are not the company, so they are never used as its domain.
 */
const GENERIC_HOSTS = new Set([
  'linkedin.com', 'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'youtube.com',
  'youtu.be', 'google.com', 'mail.google.com', 'docs.google.com', 'drive.google.com',
  'calendar.google.com', 'notion.so', 'notion.site', 'github.com', 'gitlab.com', 'reddit.com',
  'medium.com', 'substack.com', 'glassdoor.com', 'indeed.com', 'ziprecruiter.com', 'monster.com',
  'angel.co', 'wellfound.com', 'crunchbase.com', 'producthunt.com', 'scribd.com', 'calendly.com',
  'typeform.com', 'surveymonkey.com', 'eventbrite.com', 'zoom.us', 'slack.com', 'atlassian.com',
  'dropbox.com', 'docusign.com', 'hubspot.com', 'mailchimp.com', 'amazonaws.com', 'cloudfront.net',
  'herokuapp.com', 'netlify.app', 'vercel.app', 'replit.com', 'codepen.io', 'stackoverflow.com',
  'wikipedia.org', 'wikidata.org', 'ycombinator.com', 'news.ycombinator.com', 'sec.gov',
  'irs.gov', 'apple.com', 'microsoft.com', 'adobe.com', 'amazon.com', 'googleapis.com',
  // The boards themselves. A posting links back to the board it is published on.
  'jobicy.com', 'remoteok.com', 'remotive.com', 'arbeitnow.com', 'hn.algolia.com',
]);

/**
 * First labels of a host that name a service instead of a company.
 *
 * "assets.contentstack.io" is where a posting hosts its files, not the site
 * of the company that wrote the posting.
 */
const SERVICE_LABELS = new Set([
  'assets', 'cdn', 'static', 'media', 'img', 'images', 'files', 'docs', 'drive', 'mail', 'email',
  'help', 'support', 'status', 'careers', 'jobs', 'blog', 'news', 'community', 'forum', 'wiki',
  'api', 'app', 'apps', 'portal', 'account', 'login', 'signup', 'register', 'my', 'secure',
  'shop', 'store', 'content', 'pages', 'res', 'resources', 'uploads', 'download', 'go', 'out',
  'track', 'click', 'redirect', 'press', 'ir', 'investors', 'legal', 'privacy', 'terms',
]);

/**
 * Hosts of the applicant tracking systems.
 *
 * A posting on one of them carries the company in the path: "jobs.lever.co/acme"
 * is a posting of Acme. The slug is a candidate for the domain of the company.
 */
const ATS_HOST_MARKERS = [
  'greenhouse.io', 'lever.co', 'ashbyhq.com', 'workable.com', 'smartrecruiters.com',
  'bamboohr.com', 'myworkdayjobs.com', 'myworkday.com', 'jobvite.com', 'taleo.net',
  'personio.de', 'personio.com', 'teamtailor.com', 'recruitee.com', 'recruitee.com',
  'jobs.jobvite.com', 'apply.workable.com', 'join.com', 'smartrecruiters.net', 'jobs.ashbyhq.com',
];

/** Words that carry no meaning when a company name is compared with a domain. */
const NAME_STOP_WORDS = new Set([
  'inc', 'llc', 'ltd', 'plc', 'gmbh', 'bv', 'sa', 'the', 'and', 'for', 'co', 'company', 'group',
  'labs', 'lab', 'software', 'technologies', 'technology', 'systems', 'solutions', 'services',
  'holding', 'holdings', 'ventures', 'partners', 'agency', 'studio', 'digital', 'media', 'global',
  'worldwide', 'team', 'corp', 'corporation', 'ltda', 'official', 'remote', 'jobs', 'careers',
]);

const ATS_SLUG = /^[a-z0-9][a-z0-9-]{2,40}$/i;

export interface HnJobRow {
  company: string;
  role: string | null;
  location: string | null;
  url: string | null;
}

/**
 * The block elements of a text, separated by a line break.
 *
 * A parser joins the text of two paragraphs without a space, so
 * "https://acme.com" followed by "what" would become one word and the link
 * would be cut wrong.
 */
function withBlockBreaks(input: string): string {
  return input.replace(/<\s*(?:br\s*\/?|\/p\b|\/div\b|\/li\b|\/tr\b|\/h[1-6]\b|\/td\b|\/th\b)[^>]*>/gi, '\n');
}

/** Decode the HTML entities of a text. */
export function decodeEntities(input: string): string {
  if (!input) return '';
  try {
    return cheerio.load(withBlockBreaks(input)).text();
  } catch {
    return input;
  }
}

/** The text of a markup fragment, without the markup. */
export function stripHtml(input: string): string {
  if (!input) return '';
  try {
    const $ = cheerio.load(withBlockBreaks(input));
    $('script, style, noscript, iframe').remove();
    return decodeEntities($.root().text()).replace(/\s+/g, ' ').trim();
  } catch {
    return decodeEntities(input).replace(/\s+/g, ' ').trim();
  }
}

/**
 * A link without the characters of the sentence around it.
 *
 * "https://acme.com." ends with a full stop and "https://acme.com-" ends with
 * a dash. Neither belongs to the host.
 */
export function cleanUrl(url: string): string {
  let value = (url ?? '').trim();
  value = value.replace(/[.,;:!?'"\])}<>]+$/, '');
  value = value.replace(/-(\.[^./]+)?$/, '$1');
  return value;
}

/** Every http link of a markup fragment. */
export function extractLinks(input: string): string[] {
  const links: string[] = [];
  if (!input) return links;
  try {
    const $ = cheerio.load(withBlockBreaks(input));
    $('a[href]').each((_, element) => {
      const href = $(element).attr('href');
      if (href) links.push(href);
    });
  } catch {
    // Markup that cannot be parsed falls back to the links of the text.
  }
  const text = decodeEntities(input);
  for (const match of text.match(/https?:\/\/[^\s"'<>)\]]+/g) ?? []) links.push(match);
  return [...new Set(links.map(cleanUrl).filter((link) => /^https?:\/\//i.test(link)))];
}

/** The host of a link, without the www and without the port. */
export function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    return host || null;
  } catch {
    return null;
  }
}

/** True when the host is a service every company uses, not the company itself. */
export function isGenericHost(host: string): boolean {
  if (GENERIC_HOSTS.has(host)) return true;
  const labels = host.split('.');
  const first = labels[0] ?? '';
  if (SERVICE_LABELS.has(first)) return true;
  if (host.endsWith('.gov') || host.endsWith('.edu') || host.endsWith('.mil')) return true;
  return false;
}

/** True when the host belongs to an applicant tracking system. */
export function isAtsHost(host: string): boolean {
  return ATS_HOST_MARKERS.some((marker) => host === marker || host.endsWith('.' + marker));
}

/** The words of a company name that carry meaning. */
export function nameTokens(name: string): string[] {
  return (name.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter((token) => !NAME_STOP_WORDS.has(token));
}

/**
 * True when the label of a domain carries the name of the company.
 *
 * The label of "grafana.com" is "grafana" and the company is "Grafana Labs", so
 * the words of the company do not have to be equal to the label. What matters
 * is that the label carries the name, not that it repeats it word for word.
 */
export function matchesCompanyLabel(label: string, companyName: string): boolean {
  const compactLabel = label.toLowerCase().replace(/[^a-z0-9]/g, '');
  const compactName = companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (compactLabel.length < 4 || compactName.length < 3) return false;
  if (compactLabel === compactName) return true;
  const nameWords = nameTokens(companyName);
  if (!nameWords.length) return false;
  const labelWords = nameTokens(label);
  // "J.S. Held LLC" is written as "jsheld" in the domain.
  if (compactLabel === nameWords.join('')) return true;
  if (nameWords.every((word) => labelWords.includes(word))) return true;
  if (labelWords.some((word) => word.length >= 4 && nameWords.includes(word))) return true;
  // The name is the beginning or the end of the label: "Localize" and "localizejs".
  return nameWords.some(
    (word) => word.length >= 5 && (compactLabel.startsWith(word) || compactLabel.endsWith(word)),
  );
}

/** The company name of a posting, without the notes around it. */
export function cleanCompanyName(raw: string): string {
  let name = (raw ?? '').trim();
  name = name.replace(/^[*\-–—>#\s]+/, '').replace(/[\s*]+$/, '');
  // A trailing bracket carries a note, not part of the name: "Enveritas (YC S18)".
  name = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  // A company that writes its domain in the name is still the company:
  // "Oscilar.com" is Oscilar.
  name = name.replace(/\s*[.-]\s*(com|io|ai|co|dev|app|net|org|sh|so|tech|cloud|systems|group)\s*$/i, '').trim();
  name = name.replace(/[.,;]+$/, '').trim();
  return name;
}

/** True when the text can be the name of a company. */
export function isPlausibleCompanyName(name: string): boolean {
  if (!name) return false;
  if (name.length < 2 || name.length > 60) return false;
  if (name.includes('@') || name.includes('://')) return false;
  if (/\bhttps?\b/i.test(name)) return false;
  if (name.split(/\s+/).length > 6) return false;
  return true;
}

/**
 * The domain of the company, taken from the links of its own postings.
 *
 * A link that carries the name of the company wins. Without such a link the
 * host that the postings mention most often is used, because a company links
 * to its own site more often than to anything else.
 */
export function domainFromLinks(companyName: string, links: string[]): { domain: string; evidence: string } | null {
  const counts = new Map<string, number>();
  for (const link of links) {
    const host = hostOf(link);
    if (!host) continue;
    if (isGenericHost(host) || isAtsHost(host)) continue;
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  if (!counts.size) return null;

  // The host that the postings mention most often comes first, because a
  // company links to its own site more often than to anything else. A host is
  // only used when its name carries the name of the company: the domain of
  // another company is not the domain of this one.
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [host, count] of sorted) {
    const registrable = registrableDomain(host);
    const registrableLabel = registrable.split('.')[0] ?? '';
    if (matchesCompanyLabel(registrableLabel, companyName)) {
      return { domain: registrable, evidence: 'link of the posting: ' + host };
    }
    const label = host.split('.')[0] ?? '';
    if (matchesCompanyLabel(label, companyName)) {
      return { domain: host, evidence: 'link of the posting: ' + host };
    }
  }
  return null;
}

/**
 * The company slug of an applicant tracking system link.
 *
 * "jobs.lever.co/acme" is a posting of Acme, so "acme" is a candidate for the
 * domain of the company.
 */
export function atsSlugFromLinks(links: string[]): string | null {
  for (const link of links) {
    const host = hostOf(link);
    if (!host || !isAtsHost(host)) continue;
    let pathname = '';
    try {
      pathname = new URL(link).pathname;
    } catch {
      continue;
    }
    const segments = pathname.split('/').filter(Boolean);
    const candidate = segments[0] ?? '';
    if (ATS_SLUG.test(candidate) && !/^\d+$/.test(candidate)) return candidate.toLowerCase();
  }
  return null;
}

/**
 * The company rows of a "who is hiring" comment.
 *
 * The comments of those threads write one line per company, with the fields
 * separated by a bar: "Acme | Backend Engineer | Berlin | https://acme.com".
 */
export function parseHnJobRows(commentText: string): HnJobRow[] {
  const decoded = decodeEntities(commentText ?? '');
  const plain = stripHtml(decoded);
  const links = extractLinks(decoded);
  const rows: HnJobRow[] = [];
  for (const line of plain.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) continue;
    const parts = trimmed.split('|').map((part) => part.trim());
    const company = cleanCompanyName(parts[0] ?? '');
    if (!isPlausibleCompanyName(company)) continue;
    // The comments write their fields in one long line, so a field that runs
    // on for a paragraph is not a field.
    const second = parts[1] ?? '';
    const role = /^https?:\/\//i.test(second) || second.length > 80 ? null : cleanCompanyName(second) || null;
    const third = parts[2] ?? '';
    const location =
      third && !/^https?:\/\//i.test(third) && third.length <= 60 ? cleanCompanyName(third) || null : null;
    const urlInRow = parts.map((part) => extractLinks(part)[0]).find(Boolean) ?? null;
    rows.push({ company, role, location, url: urlInRow ?? links[0] ?? null });
  }
  return rows;
}

const US_PATTERNS = [/\b(?:u\.?s\.?|usa|united states|america|americas|north america)\b/i];
const OPEN_PATTERNS = [/\b(?:worldwide|anywhere|remote|global|international)\b/i];
const OTHER_PATTERNS = [
  /\b(?:uk|u\.?k\.?|united kingdom|england|scotland|wales|ireland|europe|emea|apac|anz|germany|france|spain|italy|netherlands|holland|poland|portugal|sweden|norway|denmark|finland|australia|new zealand|india|singapore|japan|china|korea|vietnam|brazil|mexico|argentina|chile|colombia|latam|latin america|israel|uae|united arab emirates|canada)\b/i,
];

/**
 * True when the location of a posting includes the United States, false when
 * it does not, and null when the posting does not say.
 */
export function usCompatibility(location: string | null | undefined): boolean | null {
  const text = (location ?? '').trim();
  if (!text) return null;
  if (US_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (OPEN_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (OTHER_PATTERNS.some((pattern) => pattern.test(text))) return false;
  return null;
}

/** A date of a posting, when it can be read. */
export function normalizeDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{9,13}$/.test(text)) {
    const number = Number(text);
    const date = new Date(text.length > 10 ? number : number * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The title of a page, without the markup. */
export function extractTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html ?? '');
  if (!match || !match[1]) return '';
  return stripHtml(match[1]).slice(0, 300);
}

/** True when the title of a page names the company. */
export function titleMentionsCompany(title: string, companyName: string): boolean {
  const text = (title ?? '').trim();
  if (!text) return false;
  const compactTitle = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const compactName = companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (compactName.length >= 5 && compactTitle.includes(compactName)) return true;
  const nameWords = nameTokens(companyName);
  const titleWords = nameTokens(text);
  return nameWords.some((word) => word.length >= 4 && titleWords.includes(word));
}
