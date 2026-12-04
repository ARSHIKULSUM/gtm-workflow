import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { domainFromWebsite } from '../../utils/domain.js';
import type { DiscoveredCompany, DiscoveredPerson, IcpSearchCriteria } from '../types.js';

const log = logger.child('wikipedia');
const API = 'https://en.wikipedia.org/w/api.php';

/** Strip wiki markup from an infobox value. */
export function cleanWikiValue(value: string): string {
  let out = value;
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  out = out.replace(/<ref[^>]*\/>/gi, '');
  out = out.replace(/\{\{(URL|url|official website|official link)\s*\|([^}]*)\}\}/gi, (_, __, url) => url.trim());
  out = out.replace(/\{\{[^}]*\}\}/g, '');
  out = out.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  out = out.replace(/\[\[([^\]]+)\]\]/g, '$1');
  out = out.replace(/<br\s*\/?>/gi, ', ');
  out = out.replace(/<[^>]{1,40}>/g, '');
  out = out.replace(/'''/g, '');
  out = out.replace(/&nbsp;/g, ' ');
  out = out.replace(/\[\d+\]/g, '');
  out = out.replace(/\s+/g, ' ').trim();
  return out.replace(/^[\s,;|]+|[\s,;|]+$/g, '');
}

/** Extract the parameters of an {{Infobox ...}} block from wikitext. */
export function parseInfobox(wikitext: string): Record<string, string> {
  const params: Record<string, string> = {};
  const start = wikitext.search(/\{\{\s*Infobox/i);
  if (start === -1) return params;
  let depth = 0;
  let end = start;
  for (let i = start; i < wikitext.length; i += 1) {
    if (wikitext[i] === '{') depth += 1;
    else if (wikitext[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  const block = wikwiktextSlice(wikitext, start, end);
  for (const line of block.split(/\n/)) {
    const m = line.match(/^\s*\|\s*([^=]{1,60}?)\s*=(.*)$/);
    if (!m || !m[1]) continue;
    const key = m[1].trim().toLowerCase().replace(/\s+/g, '_');
    const value = cleanWikiValue(m[2] ?? '');
    if (value && !params[key]) params[key] = value;
  }
  return params;
}

function wikwiktextSlice(text: string, start: number, end: number): string {
  return text.slice(start, end + 1);
}

export function parseEmployeeCount(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.replace(/,/g, '').match(/(\d{1,7})/);
  if (!match || !match[1]) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/** A key person entry that is a plain name and role pair. */
const KEY_PEOPLE_TITLE = /^(?:co-?founder|founder|chief\s+[a-z]+\s+officer|ciso|ceo|cto|cfo|cmo|cro|coo|cpo|cio|svp|evp|vp|vice\s+president|president|head\s+of|director|managing\s+director|general\s+manager|partner|principal|owner|lead|manager)(?:\b|$)/i;

function looksLikePersonName(value: string): boolean {
  const parts = value.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return false;
  return parts.every((part) => /^[A-Z][a-zA-Z'-]*$/.test(part));
}

/** Parse a key_people infobox value into people with their roles. */
export function parseKeyPeople(raw: string | undefined): DiscoveredPerson[] {
  if (!raw) return [];
  const people: DiscoveredPerson[] = [];
  const seen = new Set<string>();

  const push = (fullName: string, jobTitle: string | null): void => {
    const name = fullName.replace(/\s+/g, ' ').trim();
    if (!name || !looksLikePersonName(name)) return;
    const title = jobTitle ? jobTitle.replace(/\s+/g, ' ').trim() : null;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    people.push({
      fullName: name,
      jobTitle: title,
      department: null,
      seniority: null,
      email: null,
      phone: null,
      profileUrl: null,
      location: null,
      source: 'wikipedia',
      sourceUrl: 'https://en.wikipedia.org',
    });
  };

  // Form one: a linked entry with the role in brackets.
  const linked = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = linked.exec(raw)) !== null) {
    const name = cleanWikiValue(match[2] || match[1] || '');
    const title = cleanWikiValue(match[3] || '');
    if (!name) continue;
    push(name, title || null);
  }
  if (people.length) return people;

  // Form two: a plain list of names and roles, for example
  // "Jeff Gallino, Founder and CEO, Jonathan Ranger, Chief Customer Officer".
  const plain = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\{\s*(?:plain\s*list|plainlist|ubl|unbulleted list|hlist|flatlist)\s*\|/gi, '')
    .replace(/\}\}\s*$/g, '')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/'''/g, '')
    .replace(/\{\{[^}]*\}\}/g, ' ')
    // Template parameters such as class=nowrap are not part of the name.
    .replace(/\b(?:class|style|id|lang)\s*=\s*[^\s|]*\|?/gi, ' ')
    .replace(/^[#*\s]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  const segments = plain.split(',').map((segment) => segment.trim()).filter(Boolean);
  let pending: string | null = null;
  for (const segment of segments) {
    // "Joe Payne (president & CEO)" keeps the role in brackets.
    const bracketed = /^(.*?)\s*\(([^()]{2,40})\)\s*$/.exec(segment);
    if (bracketed) {
      if (pending) push(pending, null);
      push(bracketed[1], bracketed[2]);
      pending = null;
      continue;
    }
    if (KEY_PEOPLE_TITLE.test(segment)) {
      if (pending) {
        push(pending, segment);
        pending = null;
      }
      continue;
    }
    if (pending) push(pending, null);
    pending = segment;
  }
  if (pending) push(pending, null);

  return people;
}

async function apiGet(params: Record<string, string>): Promise<any> {
  const query = new URLSearchParams({ ...params, format: 'json', formatversion: '2' }).toString();
  const url = API + '?' + query;
  const res = await httpRequest({
    provider: 'wikipedia',
    operation: Object.keys(params)[0] || 'api',
    url,
    timeoutMs: 20_000,
    retries: 2,
    cacheTtlMs: 6 * 60 * 60 * 1000,
    respectRobots: false,
    minDelayMs: 150,
  });
  if (!res.ok) throw new Error('wikipedia api ' + res.status);
  return JSON.parse(res.body);
}

const CATEGORY_HINTS: Record<string, string[]> = {
  software: ['Software companies'],
  saas: ['Software as a service companies', 'Software companies'],
  fintech: ['Financial technology companies'],
  healthcare: ['Health technology companies'],
  ecommerce: ['E-commerce companies'],
  marketing: ['Marketing companies'],
  technology: ['Technology companies'],
  b2b: ['Business software companies'],
};

const GENERIC_CATEGORIES = ['Software companies', 'Technology companies', 'Marketing companies', 'Business software companies'];

/**
 * Wikipedia titles carry a disambiguator in brackets ("Buffer (company)",
 * "Jetti (software)"). That is not part of the company name, so it is removed
 * before the record is created.
 */
export function cleanArticleName(title: string): string {
  const trimmed = title.trim();
  const match = trimmed.match(/^(.*?)\s*\((company|software|software company|web company|internet company|technology company|inc\.?|incorporated|ltd\.?|llc|corporation|corp\.?|group|holdings|technology|technologies)\)$/i);
  return match ? match[1].trim() : trimmed;
}

function categoryCandidates(criteria: IcpSearchCriteria): string[] {
  const out: string[] = [];
  const industry = (criteria.industry || '').toLowerCase();
  const country = criteria.country || 'United States';
  // The sub industry carries its own hint list: an ICP for "software / saas"
  // has to look at the SaaS category as well, otherwise only generic software
  // companies come back.
  const subIndustry = (criteria.subIndustry || '').toLowerCase();
  const bases = Array.from(new Set([
    ...(subIndustry && subIndustry !== industry ? CATEGORY_HINTS[subIndustry] ?? [] : []),
    ...(CATEGORY_HINTS[industry] ?? []),
  ]));
  for (const base of bases) {
    // Wikipedia names geography categories as "... of the <country>" or "... based in the <country>".
    out.push('Category:' + base + ' of the ' + country);
    out.push('Category:' + base + ' based in the ' + country);
    out.push('Category:' + base);
  }
  for (const base of GENERIC_CATEGORIES) {
    out.push('Category:' + base + ' of the ' + country);
    out.push('Category:' + base);
  }
  out.push('Category:Companies of the ' + country);
  return Array.from(new Set(out));
}

export async function discoverCompaniesOnWikipedia(
  criteria: IcpSearchCriteria,
  limit: number,
): Promise<DiscoveredCompany[]> {
  const titles = new Set<string>();

  for (const category of categoryCandidates(criteria)) {
    if (titles.size >= limit * 3) break;
    try {
      const data = await apiGet({ action: 'query', list: 'categorymembers', cmtitle: category, cmtype: 'page', cmlimit: '200' });
      for (const member of (data && data.query && data.query.categorymembers) || []) {
        if (member && member.title) titles.add(member.title);
      }
    } catch (err) {
      log.debug('category lookup failed', { category: category, err: String(err) });
    }
  }

  if (titles.size < limit) {
    const terms = [criteria.industry, criteria.subIndustry].concat(criteria.keywords || []).filter(Boolean).join(' ');
    const search = (terms + ' company ' + (criteria.country || '')).trim();
    try {
      const data = await apiGet({ action: 'query', list: 'search', srsearch: search, srlimit: String(Math.min(limit * 2, 100)) });
      for (const hit of (data && data.query && data.query.search) || []) {
        if (hit && hit.title) titles.add(hit.title);
      }
    } catch (err) {
      log.warn('wikipedia search failed', { err: String(err) });
    }
  }

  const selected = Array.from(titles).slice(0, Math.max(limit * 2, 20));
  const results: DiscoveredCompany[] = [];

  for (const title of selected) {
    if (results.length >= limit) break;
    try {
      const data = await apiGet({
        action: 'query',
        prop: 'revisions|extracts|info',
        rvprop: 'content',
        rvslots: 'main',
        exintro: '1',
        explaintext: '1',
        inprop: 'url',
        titles: title,
      });
      const page = data && data.query && data.query.pages && data.query.pages[0];
      if (!page || page.missing) continue;
      const revisions = page.revisions || [];
      const slots = revisions[0] && revisions[0].slots && revisions[0].slots.main;
      const wikitext = (slots && slots.content) || '';
      const infobox = parseInfobox(wikitext);
      const website = infobox.website || infobox.url || null;
      const domain = domainFromWebsite(website);
      const name = cleanArticleName(infobox.name || page.title);
      const employees = parseEmployeeCount(infobox.num_employees || infobox.employees);
      results.push({
        name,
        website: domain ? website : null,
        domain,
        industry: infobox.industry || null,
        subIndustry: infobox.sub_industry || null,
        description: (page.extract || '').trim() || null,
        headquarters: infobox.location || infobox.headquarters || null,
        country: criteria.country || null,
        employeeCount: employees,
        linkedinUrl: null,
        source: 'wikipedia',
        sourceUrl: page.fullurl || null,
        raw: { infobox: infobox, title: page.title, normalized: normalizeCompanyName(name) },
      });
    } catch (err) {
      log.debug('article fetch failed', { title: title, err: String(err) });
    }
  }

  log.info('wikipedia discovery', { titles: titles.size, companies: results.length });
  return results;
}
