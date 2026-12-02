import { env } from '../../config/env.js';
import { normalizeDomain } from '../../utils/domain.js';
import { countryNameFromCode } from '../../utils/country.js';
import { logger } from '../../utils/logger.js';
import { IntegrationError } from '../../utils/errors.js';
import { apifyClient, type ApifyClient } from './client.js';
import { estimateMapsCost, markRunStarted, reserveBudget, settleRun, type CostEstimate } from './budget.js';
import { APIFY_SOURCE_MAPS, type GoogleMapsActorInput, type GoogleMapsPlace } from './types.js';
import type { DiscoveredCompany, IcpSearchCriteria } from '../types.js';

const log = logger.child('apify-maps');

export const MAPS_PROVIDER_ID = APIFY_SOURCE_MAPS;

export interface MapsSearchPlan {
  input: GoogleMapsActorInput;
  terms: string[];
  locations: string[];
  /** Places the run can return at most. */
  estimatedPlaces: number;
  estimate: CostEstimate;
}

/** Google Maps searches for a kind of place, never for "term in location". */
function normalizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .replace(/\s+in\s+[^,]+$/i, '')
    .replace(/\s*[-|]\s*(near me|online|jobs?)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildTerms(criteria: IcpSearchCriteria): string[] {
  const raw = [...(criteria.keywords ?? []), criteria.subIndustry, criteria.industry].filter(
    (value): value is string => Boolean(value && value.trim()),
  );
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const value of raw) {
    const term = normalizeSearchTerm(value);
    if (!term || term.length < 2) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length >= 5) break;
  }
  return terms;
}

function buildLocations(criteria: IcpSearchCriteria): string[] {
  const city = criteria.city?.trim();
  const state = criteria.state?.trim();
  const country = criteria.country?.trim();
  const locations: string[] = [];
  if (city && state && country) locations.push(`${city}, ${state}, ${country}`);
  else if (city && country) locations.push(`${city}, ${country}`);
  else if (city && state) locations.push(`${city}, ${state}`);
  else if (city) locations.push(city);
  else if (state && country) locations.push(`${state}, ${country}`);
  else if (country) locations.push(country);
  return locations.slice(0, 3);
}

/**
 * Translate an ICP profile into a Google Maps run.
 *
 * The Actor multiplies search terms, locations and places per search, so the
 * places per search are reduced until the total fits into the per-run cap.
 */
export function buildMapsSearchPlan(criteria: IcpSearchCriteria, count: number): MapsSearchPlan {
  const terms = buildTerms(criteria);
  const locations = buildLocations(criteria);
  if (!terms.length) {
    throw new IntegrationError({
      provider: MAPS_PROVIDER_ID,
      message: 'Google Maps discovery needs at least one keyword or an industry on the ICP profile',
      retryable: false,
    });
  }
  if (!locations.length) {
    throw new IntegrationError({
      provider: MAPS_PROVIDER_ID,
      message: 'Google Maps discovery needs a city, state or country on the ICP profile',
      retryable: false,
    });
  }

  const cap = env.APIFY_MAX_PLACES_PER_RUN;
  const combos = terms.length * locations.length;
  const perSearch = Math.max(1, Math.min(cap / combos, Math.ceil(Math.max(1, count) / combos)));
  const estimatedPlaces = Math.min(cap, Math.round(perSearch) * combos);

  const languages = env.APIFY_MAPS_LANGUAGES.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 5);

  const input: GoogleMapsActorInput = {
    searchStringsArray: terms,
    locationQueries: locations,
    maxCrawledPlacesPerSearch: Math.round(perSearch),
    languages: languages.length ? languages : undefined,
    skipClosedPlaces: true,
    skipPlacesNotMatchingSearch: true,
    extractContactsFromWebsite: env.APIFY_MAPS_EXTRACT_CONTACTS,
    extractPlaceDetails: env.APIFY_MAPS_EXTRACT_DETAILS,
    maxReviewsPerPlace: 0,
  };

  const estimate = estimateMapsCost(estimatedPlaces, {
    extractContacts: env.APIFY_MAPS_EXTRACT_CONTACTS,
    extractDetails: env.APIFY_MAPS_EXTRACT_DETAILS,
  });

  return { input, terms, locations, estimatedPlaces, estimate };
}

/** Map one Google Maps place onto the internal company shape. */
export function mapPlaceToCompany(place: GoogleMapsPlace): DiscoveredCompany | null {
  const name = (place.title ?? place.localTitle ?? '').trim();
  if (!name) return null;
  const website = place.website?.trim() || null;
  const domain = website ? normalizeDomain(website) : null;
  const headquarters = [place.city, place.state, place.countryCode].filter(Boolean).join(', ') || place.address?.trim() || null;
  return {
    name,
    website,
    domain: domain && domain.includes('.') ? domain : null,
    industry: place.categoryName?.trim() || place.categories?.[0]?.trim() || null,
    subIndustry: null,
    description: place.description?.trim() || null,
    headquarters,
    country: countryNameFromCode(place.countryCode),
    employeeCount: null,
    linkedinUrl: null,
    source: MAPS_PROVIDER_ID,
    sourceUrl: place.url ?? (place.placeId ? 'https://www.google.com/maps/search/?api=1&query_place_id=' + place.placeId : null),
    raw: place as unknown as Record<string, unknown>,
  };
}

export interface MapsDiscoveryResult {
  companies: DiscoveredCompany[];
  estimate: CostEstimate;
  runId: string | null;
  apifyRunId: string | null;
  datasetId: string | null;
  actualUsd: number | null;
  units: number;
}

export interface MapsDiscoveryOptions {
  count?: number;
  icpId?: string | null;
  client?: ApifyClient;
}

/**
 * Run the Google Maps Actor for an ICP profile and return the companies.
 * The cost is estimated and reserved before the run; the platform enforces the
 * same ceiling so the Actor can never exceed the remaining budget.
 */
export async function discoverCompaniesOnGoogleMaps(
  criteria: IcpSearchCriteria,
  options: MapsDiscoveryOptions = {},
): Promise<MapsDiscoveryResult> {
  const client = options.client ?? apifyClient();
  if (!client.isConfigured()) {
    throw new IntegrationError({
      provider: MAPS_PROVIDER_ID,
      message: 'APIFY_TOKEN is not configured - Google Maps discovery is skipped',
      retryable: false,
    });
  }

  const count = options.count ?? 20;
  const plan = buildMapsSearchPlan(criteria, count);
  const reservation = reserveBudget(plan.estimate, {
    purpose: 'company_discovery',
    input: plan.input as unknown as Record<string, unknown>,
    icpId: options.icpId ?? null,
  });

  try {
    const started = await client.startRun(env.APIFY_MAPS_ACTOR, plan.input as unknown as Record<string, unknown>, {
      maxTotalChargeUsd: reservation.maxTotalChargeUsd,
    });
    markRunStarted(reservation.rowId, started.id, started.defaultDatasetId ?? null);

    const finished = await client.waitForRun(started.id);
    if (finished.status !== 'SUCCEEDED') {
      settleRun(reservation.rowId, {
        status: 'failed',
        error: finished.error?.message ?? ('run ended with status ' + finished.status),
        datasetId: finished.defaultDatasetId ?? null,
      });
      throw new IntegrationError({
        provider: MAPS_PROVIDER_ID,
        message: 'Google Maps run failed: ' + (finished.error?.message ?? finished.status),
        retryable: true,
      });
    }

    const datasetId = finished.defaultDatasetId ?? started.defaultDatasetId ?? null;
    const places: GoogleMapsPlace[] = [];
    if (datasetId) {
      const page = await client.getDatasetItems(datasetId, { limit: plan.estimatedPlaces * 2 + 10 });
      for (const item of page.items) places.push(item as unknown as GoogleMapsPlace);
    }

    const companies = places
      .map((place) => mapPlaceToCompany(place))
      .filter((company): company is DiscoveredCompany => company !== null)
      .slice(0, Math.max(count, 1) * 2);

    // The platform usage report is used when it is available. The local
    // estimate is the floor so an under-reported charge can never free budget.
    const reported = typeof finished.usageTotalUsd === 'number' ? finished.usageTotalUsd : 0;
    const actualUsd = Math.max(reported, plan.estimate.estimatedUsd);

    settleRun(reservation.rowId, {
      status: 'succeeded',
      actualUsd,
      actualUnits: places.length,
      datasetId,
      summary: { terms: plan.terms, locations: plan.locations, companies: companies.length },
    });

    log.info('google maps discovery finished', { companies: companies.length, places: places.length, actualUsd });
    return {
      companies,
      estimate: plan.estimate,
      runId: reservation.rowId,
      apifyRunId: finished.id,
      datasetId,
      actualUsd,
      units: places.length,
    };
  } catch (err) {
    const row = err instanceof Error ? err.message : String(err);
    settleRun(reservation.rowId, { status: 'failed', error: row });
    throw err;
  }
}
