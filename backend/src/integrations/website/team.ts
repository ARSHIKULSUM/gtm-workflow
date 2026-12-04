import * as cheerio from 'cheerio';
import type { DiscoveredPerson } from '../types.js';

export const TITLE_KEYWORDS = [
  'chief executive officer', 'chief operating officer', 'chief financial officer',
  'chief marketing officer', 'chief revenue officer', 'chief technology officer',
  'chief information officer', 'chief customer officer', 'chief people officer',
  'chief product officer', 'chief legal officer', 'chief strategy officer',
  'co-founder', 'cofounder', 'founder', 'vice president', 'svp', 'evp', 'vp',
  'head of', 'director of', 'general manager', 'managing director', 'president',
  'ceo', 'cto', 'cfo', 'coo', 'cmo', 'cro', 'cio', 'cpo', 'ciso', 'chief',
  'partner', 'principal', 'owner', 'lead',
];

export const SENIORITY_BY_TITLE: { match: string; level: string }[] = [
  { match: 'chief', level: 'c_suite' },
  { match: 'founder', level: 'founder' },
  { match: 'owner', level: 'founder' },
  { match: 'president', level: 'c_suite' },
  { match: 'vice president', level: 'vp' },
  { match: 'vp', level: 'vp' },
  { match: 'svp', level: 'vp' },
  { match: 'evp', level: 'vp' },
  { match: 'head of', level: 'director' },
  { match: 'director', level: 'director' },
  { match: 'manager', level: 'manager' },
  { match: 'lead', level: 'manager' },
];

/**
 * The abbreviations of the chief roles.
 *
 * "CEO of ABBYY Group" carries no "chief", so the title alone would leave the
 * person without a level.
 */
const C_SUITE_ABBREVIATION = /\b(ceo|cto|cfo|cmo|cro|coo|cio|cpo|ciso)\b/;

export function seniorityFromTitle(title: string | null | undefined): string | null {
  if (!title) return null;
  const lower = title.toLowerCase();
  for (const rule of SENIORITY_BY_TITLE) {
    if (lower.includes(rule.match)) return rule.level;
  }
  if (C_SUITE_ABBREVIATION.test(lower)) return 'c_suite';
  return null;
}

export function departmentFromTitle(title: string | null | undefined): string | null {
  if (!title) return null;
  const lower = title.toLowerCase();
  const map: [string, string][] = [
    ['sales', 'sales'], ['revenue', 'revenue'], ['marketing', 'marketing'], ['growth', 'growth'],
    ['operations', 'operations'], ['revops', 'revenue_operations'], ['finance', 'finance'],
    ['engineering', 'engineering'], ['technology', 'engineering'], ['product', 'product'],
    ['customer success', 'customer_success'], ['people', 'people'], ['hr', 'people'],
  ];
  for (const [needle, dept] of map) {
    if (lower.includes(needle)) return dept;
  }
  return null;
}

/**
 * Words that never belong to a person's name.
 *
 * Site navigation is written in capitals, so a card that only holds the menu
 * looks like a name to a pattern. These words reject it.
 */
const NON_PERSON_WORDS = new Set([
  'about', 'us', 'company', 'companies', 'leadership', 'services', 'service', 'analyze',
  'promotions', 'menu', 'boards', 'products', 'product', 'solutions', 'solution', 'home',
  'learn', 'more', 'read', 'blog', 'news', 'support', 'contact', 'careers', 'customers',
  'customer', 'pricing', 'platform', 'overview', 'features', 'resources', 'events',
  'partners', 'partner', 'community', 'login', 'sign', 'get', 'demo', 'start', 'stories',
  'story', 'latest', 'newsletter', 'subscribe', 'follow', 'copyright', 'privacy', 'terms',
  'search', 'view', 'explore', 'discover', 'join', 'apply', 'now', 'all', 'any', 'top',
  'new', 'best', 'free', 'try', 'talk', 'who', 'what', 'why', 'how', 'when', 'where',
  'need', 'needs', 'want', 'your', 'our', 'my', 'the', 'and', 'for', 'with', 'from',
  'that', 'this', 'does', 'can', 'will', 'are', 'was', 'were', 'has', 'have', 'had',
  'its', 'they', 'them', 'their', 'we', 'you', 'digital', 'systems', 'analytics',
  'business', 'global', 'world', 'annual', 'report', 'insights', 'whitepaper', 'ebook',
  'webinar', 'event', 'plans', 'plan', 'trial', 'book', 'filter', 'sort', 'list', 'grid',
  'table', 'column', 'close', 'open', 'select', 'choose', 'show', 'hide', 'edit', 'delete',
  'save', 'cancel', 'submit', 'continue', 'back', 'next', 'previous', 'skip', 'loading',
  'error', 'success', 'warning', 'details', 'summary', 'article', 'post', 'author',
  'review', 'comment', 'reply', 'share', 'like', 'related', 'recommended', 'popular',
  'trending', 'newest', 'oldest', 'less', 'settings', 'profile', 'account', 'logout',
  'signin', 'signup', 'register', 'forgot', 'reset', 'password', 'email', 'phone',
  'address', 'city', 'country', 'state', 'zip', 'postal', 'organization', 'organisation',
  'department', 'team', 'staff', 'employee', 'employees', 'client', 'clients', 'vendor',
  'supplier', 'provider', 'agency', 'studio', 'labs', 'group', 'holdings', 'ventures',
  'inc', 'llc', 'ltd', 'corp', 'gmbh', 'plc',
]);

const NAME_CLASS = /(^|[\s_-])(name|fullname|full-name|person-name|member-name|display-name)([\s_-]|$)/i;
const TITLE_CLASS = /(^|[\s_-])(title|role|position|jobtitle|job-title|designation)([\s_-]|$)/i;

function looksLikeName(value: string): boolean {
  // Years, money and punctuation mean the text is not a person's name.
  if (/[\d:$€£%]/.test(value)) return false;
  const cleaned = value.replace(/[^A-Za-z\s'\u2019-]/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length < 2 || parts.length > 5) return false;
  if (!/^[A-Z][a-zA-Z'\u2019-]*$/.test(parts[0] ?? '')) return false;
  return parts.every((part) => /^[A-Z][a-zA-Z'\u2019-]*$/.test(part));
}

function isTitleish(value: string): boolean {
  const lower = value.toLowerCase();
  if (lower.includes('$') || lower.includes('%')) return false;
  // A job title carries its keyword near the start, not somewhere in the middle of a sentence.
  return TITLE_KEYWORDS.some((keyword) => lower.indexOf(keyword) !== -1 && lower.indexOf(keyword) <= 40);
}

/** Trim trailing prose and page chrome out of a job title. */
function cleanTitle(value: string): string {
  let title = value.replace(/\s+/g, ' ').trim();
  // Card text often runs two words together: "SolutionsVP Worldwide".
  title = title.replace(/([a-z])(VP|SVP|EVP|CEO|CTO|CFO|CMO|CRO|COO|CPO|CIO|CISO|Director|Manager|Engineer|Lead|Head|President|Founder|Officer|Partner|Principal|Owner)\b/g, '$1 $2');
  // A middle dot or pipe usually separates the role from a location or extra prose.
  title = (title.split('·')[0] ?? title).trim();
  title = (title.split('|')[0] ?? title).trim();
  title = title.replace(/\s*[Ll]earn more\b.*$/, '');
  title = title.replace(/\s*\.\s+[A-Z][a-z]+.*$/, '');
  title = title.replace(/\s*[-–—]\s*[A-Z][a-z]+\s+(about|and)\b.*$/, '');
  title = title.replace(/[.,;:$]+$/, '');
  if (title.length > 80) title = title.slice(0, 80).trim();
  return stripEmployerPrefix(title);
}

/** A real person name never contains a job title keyword. */
function nameLooksLikeLabel(value: string): boolean {
  const lower = value.toLowerCase();
  return TITLE_KEYWORDS.some((keyword) => lower.includes(keyword));
}

/** Navigation text is not a person. */
function nameLooksLikeNavigation(value: string): boolean {
  const words = value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z]+/)
    .map((word) => word.toLowerCase())
    .filter(Boolean);
  return words.some((word) => NON_PERSON_WORDS.has(word));
}

/**
 * The first word of a job title.
 *
 * Cards often put the employer between the name and the role
 * ("Albert Autin - The Trade Desk - Lead Database Reliability Engineering"),
 * so the role is cut out of the text and everything before it is dropped.
 */
const TITLE_START = /(?:^|\s)(co-?founder|founder|chief\s+[a-z]+\s+officer|ciso|ceo|cto|cfo|cmo|cro|coo|cpo|cio|svp|evp|vp|vice\s+president|president|head\s+of|director\s+of|managing\s+director|general\s+manager|partner|principal|owner|lead|manager|engineer|developer|designer|specialist|analyst|consultant|administrator|coordinator|officer|representative|marketer|recruiter|scientist|researcher)\b/i;

function stripEmployerPrefix(title: string): string {
  const match = TITLE_START.exec(title);
  if (!match || match.index <= 0) return title;
  const prefix = title.slice(0, match.index).trim();
  if (!prefix || prefix.split(/\s+/).length > 4) return title;
  return title.slice(match.index).trim();
}

const TITLE_WORD = '(?:Co-?Founder|Founder|Chief\s+[A-Za-z]+\s+Officer|CISO|CEO|CTO|CFO|CMO|CRO|COO|CPO|CIO|VP|Vice\s+President|SVP|EVP|President|Head\s+of|Director\s+of|Managing\s+Director|General\s+Manager|Partner|Principal|Owner|Lead)';
const TEXT_NAME_PATTERN = new RegExp(
  '([A-Z][a-zA-Z\'\u2019-]+(?: [A-Z][a-zA-Z\'\u2019-]+){1,3})\\s*(?:[-\u2013\u2014|]\\s|,\\s|:\\s)(' + TITLE_WORD + '[^,;|]{0,40})',
  'g',
);

export function extractPeopleFromHtml(html: string, sourceUrl: string): DiscoveredPerson[] {
  const $ = cheerio.load(html);
  const people: DiscoveredPerson[] = [];
  const seen = new Set<string>();

  const push = (
    fullName: string,
    jobTitle: string | null,
    email: string | null,
    phone: string | null,
    profileUrl: string | null,
  ): void => {
    const name = fullName.replace(/\s+/g, ' ').trim();
    if (!name || name.length < 3 || name.length > 80) return;
    if (!looksLikeName(name)) return;
    if (nameLooksLikeLabel(name)) return;
    if (nameLooksLikeNavigation(name)) return;
    const title = jobTitle ? cleanTitle(jobTitle) : null;
    // A card that ends in a call to action is a link, not a person.
    if (title && /\b(read the article|learn more|see (?:the )?(?:details|more)|download|sign up|get started|book a demo|subscribe)\b/i.test(title)) return;
    const key = name.toLowerCase() + '|' + (title || '').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    people.push({
      fullName: name,
      jobTitle: title,
      department: departmentFromTitle(title),
      seniority: seniorityFromTitle(title),
      email,
      phone,
      profileUrl,
      location: null,
      source: 'company_website',
      sourceUrl,
    });
  };

  // Strategy 1: JSON-LD Person nodes.
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    try {
      const parsed = JSON.parse(raw) as any;
      const nodes = Array.isArray(parsed) ? parsed : parsed && parsed['@graph'] ? parsed['@graph'] : [parsed];
      for (const node of nodes) {
        const types = ([] as string[]).concat((node && node['@type']) || []);
        if (!types.includes('Person')) continue;
        const name = typeof node.name === 'string' ? node.name : '';
        const title = node.jobTitle || node.title || null;
        const email = typeof node.email === 'string' ? node.email : null;
        const phone = typeof node.telephone === 'string' ? node.telephone : null;
        const profile = node.url && typeof node.url === 'string' ? node.url : null;
        push(name, title, email, phone, profile);
      }
    } catch {
      // invalid JSON-LD is common; ignore
    }
  });

  // Strategy 2: card containers that look like a single person entry.
  const selectors = [
    'li', 'article', 'tr',
    'div.team-member', 'div.person', 'div.card', 'div[class*="team-member"]',
    'div[class*="member"]', 'div[class*="person"]', 'div[class*="profile"]',
    'section > div', 'div > div',
  ].join(', ');

  $(selectors).each((_, el) => {
    const node = $(el);
    const headings = node.find('h1, h2, h3, h4, h5, h6');
    if (headings.length > 1) return;

    // A table row holds several people: a name in one cell, a role in the
    // next. Read as one block the row becomes one person whose title is the
    // rest of the row, so the cells are read one by one.
    if (node.is('tr')) {
      const cells = node
        .find('td, th')
        .map((_, cell) => $(cell).text().replace(/\s+/g, ' ').trim())
        .get()
        .filter(Boolean);
      for (let index = 0; index < cells.length; index += 1) {
        const candidate = cells[index] ?? '';
        if (!looksLikeName(candidate)) continue;
        if (nameLooksLikeLabel(candidate) || nameLooksLikeNavigation(candidate)) continue;
        let title: string | null = null;
        for (let next = index + 1; next < cells.length && next <= index + 2; next += 1) {
          const text = cells[next] ?? '';
          if (isTitleish(text) && text.split(/\s+/).length <= 8) {
            title = text;
            break;
          }
        }
        if (!title) continue;
        const mailto = node.find('a[href^="mailto:"]').first().attr('href') || null;
        const profile = node.find('a[href*="linkedin.com"]').first().attr('href') || null;
        push(
          candidate,
          title,
          mailto ? mailto.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase() : null,
          null,
          profile,
        );
      }
      return;
    }

    const text = node.text().replace(/\s+/g, ' ').trim();
    if (!text || text.length > 400) return;
    if (!isTitleish(text)) return;

    const elements = node.find('*');
    const titleEl = elements.filter((__, child) => TITLE_CLASS.test($(child).attr('class') || '')).first();
    const nameEl = elements.filter((__, child) => NAME_CLASS.test($(child).attr('class') || '')).first();

    let title = titleEl.length ? titleEl.text().trim() : '';
    let name = nameEl.length ? nameEl.text().trim() : '';
    if (!name) name = headings.first().text().trim();
    if (!name) {
      const alt = node.find('img[alt]').first().attr('alt');
      if (alt) name = alt.trim();
    }
    if (!title && name) {
      const index = text.toLowerCase().indexOf(name.toLowerCase());
      if (index >= 0) {
        title = text
          .slice(index + name.length)
          .replace(/^[\s|,;:–—\u2014-]+/, '')
          .trim()
          .slice(0, 120);
        // A job title is a few words. More than that is the prose around it.
        const words = title.split(/\s+/).filter(Boolean);
        if (words.length > 10) title = words.slice(0, 10).join(' ');
      }
    }
    if (!name || !title) return;
    if (!isTitleish(title)) return;

    const mailto = node.find('a[href^="mailto:"]').first().attr('href') || null;
    const emailFromMailto = mailto ? mailto.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase() : null;
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/);
    const phoneMatch = text.match(/\+?\d{1,3}[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
    const profile = node.find('a[href*="linkedin.com"]').first().attr('href') || null;
    const email = emailFromMailto || (emailMatch ? emailMatch[0].toLowerCase() : null);
    push(name, title, email, phoneMatch ? phoneMatch[0].trim() : null, profile);
  });

  // Strategy 3: plain text patterns such as "Jane Doe - CEO".
  const bodyText = $('body').text().replace(/\s+/g, ' ');
  TEXT_NAME_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TEXT_NAME_PATTERN.exec(bodyText)) !== null) {
    const title = match[2].trim().replace(/\s+/g, ' ');
    if (!isTitleish(title)) continue;
    push(match[1].trim(), title, null, null, null);
  }

  return people;
}
