import { env } from '../../config/env.js';
import { apifyClient } from './client.js';
import { getBudgetState, type BudgetState } from './budget.js';
import { isLinkedinEnabled, linkedinProfileFields } from './linkedin.js';
import { APIFY_SOURCE_LINKEDIN, APIFY_SOURCE_MAPS } from './types.js';

export * from './types.js';
export * from './budget.js';
export * from './client.js';
export * from './maps.js';
export * from './linkedin.js';

export interface ApifyActorStatus {
  id: string;
  provider: string;
  actor: string;
  enabled: boolean;
  unit: 'places' | 'profiles';
  priceNote: string;
  note: string;
}

export interface ApifyPlatformCredit {
  usedUsd: number;
  limitUsd: number;
  remainingUsd: number;
}

export interface ApifyStatus {
  configured: boolean;
  requiresKey: string;
  actors: ApifyActorStatus[];
  budget: BudgetState;
  /** Credit reported by the Apify account, or null when it cannot be read. */
  platformCredit: ApifyPlatformCredit | null;
  limits: {
    maxPlacesPerRun: number;
    maxProfilesPerRun: number;
    maxRunChargeUsd: number;
    budgetUsd: number;
  };
  note: string;
}

export function apifyActorStatuses(): ApifyActorStatus[] {
  return [
    {
      id: APIFY_SOURCE_MAPS,
      provider: APIFY_SOURCE_MAPS,
      actor: env.APIFY_MAPS_ACTOR,
      enabled: Boolean(env.APIFY_TOKEN),
      unit: 'places',
      priceNote: '$' + env.APIFY_MAPS_PRICE_PER_1000_PLACES + ' per 1,000 places',
      note: 'Company discovery from Google Maps. Opt-in per request.',
    },
    {
      id: APIFY_SOURCE_LINKEDIN,
      provider: APIFY_SOURCE_LINKEDIN,
      actor: env.APIFY_LINKEDIN_ACTOR,
      enabled: isLinkedinEnabled(),
      unit: 'profiles',
      priceNote: '$' + env.APIFY_LINKEDIN_PRICE_PER_1000_PROFILES + ' per 1,000 profiles',
      note: 'Opt-in twice: APIFY_LINKEDIN_ENABLED=true plus an explicit request. Personal data - handle with care.',
    },
  ];
}

/**
 * Status of the optional Apify integration.
 *
 * The platform credit is read from the Apify account when a token is present.
 * When the account does not expose it the value stays null instead of being
 * guessed - the local ledger remains authoritative for the guardrail.
 */
export async function getApifyStatus(): Promise<ApifyStatus> {
  const client = apifyClient();
  const configured = client.isConfigured();
  const platformCredit = configured ? await client.getRemainingPlatformCredit() : null;
  return {
    configured,
    requiresKey: 'APIFY_TOKEN',
    actors: apifyActorStatuses(),
    budget: getBudgetState(),
    platformCredit,
    limits: {
      maxPlacesPerRun: env.APIFY_MAX_PLACES_PER_RUN,
      maxProfilesPerRun: env.APIFY_MAX_PROFILES_PER_RUN,
      maxRunChargeUsd: env.APIFY_MAX_RUN_CHARGE_USD,
      budgetUsd: env.APIFY_BUDGET_USD,
    },
    note:
      'Apify Actors are paid per event. Every run is estimated and reserved against the local budget before it starts, and the platform enforces the same ceiling through maxTotalChargeUsd.',
  };
}

export function linkedinProfileFieldList(): string[] {
  return linkedinProfileFields();
}
