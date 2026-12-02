import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeCompanyName } from '../../utils/text.js';
import { normalizeDomain } from '../../utils/domain.js';
import type { DiscoveredCompany, IcpSearchCriteria } from '../types.js';

const log = logger.child('wikidata');
const API = 'https://www.wikidata.org/w/api.php';

/**
 * Wikidata is queried through the MediaWiki API.
 * The SPARQL endpoint (query.wikidata.org/sparql) is disallowed by that host's
 * robots.txt, so it is deliberately not used.
 */
const COUNTRY_QIDS: Record<string, string> = {
  'united states': 'Q30',
  'united states of america': 'Q30',
  usa: 'Q30',
  us: 'Q30',
  'united kingdom': 'Q145',
  uk: 'Q145',
  canada: 'Q16',
  germany: 'Q183',
  france: 'Q142',
  australia: 'Q408',
  india: 'Q668',
  netherlands: 'Q55',
  spain: 'Q29',
  ireland: 'Q27',
  brazil: 'Q155',
  singapore: 'Q334',
  sweden: 'Q34',
  norway: 'Q20',
  denmark: 'Q35',
  finland: 'Q33',
  israel: 'Q801',
  'united arab emirates': 'Q784',
  'south africa': 'Q258',
};

async function apiGet(params: Record<string, string>): Promise<any> {
  const query = new URLSearchParams({ ...params, format: 'json', formatversion: '2' }).toString();
  const res = await httpRequest({
    provider: 'wikidata',
    operation: Object.keys(params)[0] || 'api',
    url: API + '?' + query,
    timeoutMs: 25_000,
    retries: 2,
    cacheTtlMs: 12 * 60 * 60 * 1000,
    respectRobots: false,
    minDelayMs: 150,
  });
  if (!res.ok) throw new Error('wikidata api ' + res.status);
  return JSON.parse(res.body);
}

async function resolveCountryQid(country: string): Promise<string | null> {
  const key = country.trim().toLowerCase();
  if (COUNTRY_QIDS[key]) return COUNTRY_QIDS[key] ?? null;
  try {
    const data = await apiGet({
      action: 'wbsearchentities',
      search: country,
      language: 'en',
      uselang: 'en',
      type: 'item',
      limit: '1',
    });
    const hit = (data?.search ?? [])[0];
    return hit?.id ?? null;
  } catch {
    return null;
  }
}

interface Entity {
  id: string;
  labels?: Record<string, { value: string }>;
  claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
}

function claimValue(entity: Entity | undefined, property: string): unknown {
  const claim = entity?.claims?.[property]?.[0];
  return claim?.mainsnak?.datavalue?.value;
}

function employeesFromQuantity(value: unknown): number | null {
  if (value && typeof value === 'object' && 'amount' in (value as Record<string, unknown>)) {
    const amount = String((value as { amount: unknown }).amount).replace(/[^\d.]/g, '');
    const parsed = Number(amount);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function entityId(value: unknown): string | null {
  if (value && typeof value === 'object' && 'id' in (value as Record<string, unknown>)) {
    return String((value as { id: unknown }).id);
  }
  return null;
}

export async function discoverCompaniesOnWikidata(
  criteria: IcpSearchCriteria,
  limit: number,
): Promise<DiscoveredCompany[]> {
  try {
    const countryQid = await resolveCountryQid(criteria.country ?? 'United States');
    if (!countryQid) {
      log.warn('could not resolve country for wikidata discovery', { country: criteria.country });
      return [];
    }

    const terms = [criteria.industry, criteria.subIndustry, ...(criteria.keywords ?? [])]
      .filter((term): term is string => Boolean(term))
      .map((term) => term.trim())
      .filter(Boolean);

    const search = ['haswbstatement:P31=Q4830453', 'haswbstatement:P17=' + countryQid]
      .concat(terms.length ? terms : ['software'])
      .join(' ');

    const searchData = await apiGet({
      action: 'query',
      list: 'search',
      srsearch: search,
      srnamespace: '0',
      srlimit: String(Math.min(limit * 4, 100)),
    });
    const ids: string[] = (searchData?.query?.search ?? []).map((hit: any) => hit.title);
    if (!ids.length) {
      log.info('wikidata discovery returned no entities');
      return [];
    }

    const entityData = await apiGet({
      action: 'wbgetentities',
      ids: ids.slice(0, limit * 2).join('|'),
      props: 'labels|claims',
      languages: 'en',
    });
    const entities: Entity[] = Object.values(entityData?.entities ?? {}) as Entity[];

    // Resolve referenced entities (industry, headquarters, country) to labels.
    const referenced = new Set<string>();
    for (const entity of entities) {
      for (const property of ['P452', 'P159', 'P17']) {
        const id = entityId(claimValue(entity, property));
        if (id) referenced.add(id);
      }
    }
    const labelMap = new Map<string, string>();
    if (referenced.size) {
      try {
        const labelData = await apiGet({
          action: 'wbgetentities',
          ids: [...referenced].join('|'),
          props: 'labels',
          languages: 'en',
        });
        for (const [id, entity] of Object.entries(labelData?.entities ?? {})) {
          const label = (entity as Entity).labels?.en?.value;
          if (label) labelMap.set(id, label);
        }
      } catch (err) {
        log.debug('could not resolve wikidata reference labels', { err: String(err) });
      }
    }

    const out: DiscoveredCompany[] = [];
    for (const entity of entities) {
      if (out.length >= limit) break;
      const name = entity.labels?.en?.value;
      if (!name) continue;
      const website = claimValue(entity, 'P856');
      const employees = employeesFromQuantity(claimValue(entity, 'P1128'));
      const industryId = entityId(claimValue(entity, 'P452'));
      const hqId = entityId(claimValue(entity, 'P159'));
      const countryId = entityId(claimValue(entity, 'P17'));
      out.push({
        name,
        website: typeof website === 'string' ? website : null,
        domain: typeof website === 'string' ? normalizeDomain(website) : null,
        industry: industryId ? labelMap.get(industryId) ?? null : null,
        subIndustry: null,
        description: null,
        headquarters: hqId ? labelMap.get(hqId) ?? null : null,
        country: countryId ? labelMap.get(countryId) ?? null : (criteria.country ?? null),
        employeeCount: employees,
        linkedinUrl: null,
        source: 'wikidata',
        sourceUrl: 'https://www.wikidata.org/wiki/' + entity.id,
        raw: { qid: entity.id, normalized: normalizeCompanyName(name) },
      });
    }

    log.info('wikidata discovery', { found: out.length, requested: limit });
    return out;
  } catch (err) {
    log.warn('wikidata discovery failed', { err: String(err) });
    return [];
  }
}
