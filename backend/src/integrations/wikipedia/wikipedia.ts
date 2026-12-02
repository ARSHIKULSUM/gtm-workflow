import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { normalizeDomain } from '../../utils/domain.js';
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

/** Parse a key_people infobox value into people with their roles. */
export function parseKeyPeople(raw: string | undefined): DiscoveredPerson[] {
  if (!raw) return [];
  const people: DiscoveredPerson[] = [];
  const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const name = cleanWikiValue(match[2] || match[1] || '');
    const title = cleanWikiValue(match[3] || '');
    if (!name) continue;
    people.push({
      fullName: name,
      jobTitle: title || null,
      department: null,
      seniority: null,
      email: null,
      phone: null,
      profileUrl: null,
      location: null,
      source: 'wikipedia',
      sourceUrl: 'https://en.wikipedia.org',
    });
  }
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
  saas: ['Software companies', 'Software as a service companies'],
  fintech: ['Financial technology companies'],
  healthcare: ['Health technology companies'],
  ecommerce: ['E-commerce companies'],
  marketing: ['Marketing companies'],
  technology: ['Technology companies'],
  b2b: ['Business software companies'],
};

const GENERIC_CATEGORIES = ['Software companies', 'Technology companies', 'Marketing companies', 'Business software companies'];

function categoryCandidates(criteria: IcpSearchCriteria): string[] {
  const out: string[] = [];
  const industry = (criteria.industry || '').toLowerCase();
  const country = criteria.country || 'United States';
  const bases = CATEGORY_HINTS[industry] ?? [];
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
      const name = infobox.name || page.title;
      const employees = parseEmployeeCount(infobox.num_employees || infobox.employees);
      results.push({
        name,
        website,
        domain: website ? normalizeDomain(website) : null,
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
