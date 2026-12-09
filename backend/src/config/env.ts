import fs from 'node:fs';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/** Locate a .env file in cwd or a parent directory (supports running from repo root). */
function findEnvFile(): string | undefined {
  let dir = process.cwd();
  for (let i = 0; i < 4; i += 1) {
    const candidates = [path.join(dir, '.env'), path.join(dir, 'backend', '.env')];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

const envFile = findEnvFile();
if (envFile) loadDotenv({ path: envFile });

/** Empty strings are treated as "not configured". */
const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const boolFlag = (fallback: boolean) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()) : v),
    z.boolean().default(fallback),
  );

/**
 * True on Vercel: functions run on an ephemeral, read-only filesystem and
 * have no long-lived process, so a couple of defaults change (see docs/setup.md).
 */
const isServerless = Boolean(process.env.VERCEL);

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  // A Vercel function can only write to /tmp and the file does not survive a
  // cold start, so the database lives there by default (docs/setup.md).
  DATABASE_URL: z.string().default(isServerless ? '/tmp/opengtm.db' : './data/opengtm.db'),
  // The hosted libSQL database (Turso) that keeps the database between cold
  // starts. Without it the data only lives on the machine that wrote it.
  DATABASE_SYNC_URL: optionalString,
  // The credential of the hosted database.
  DATABASE_AUTH_TOKEN: optionalString,

  MINIMAX_API_KEY: optionalString,
  MINIMAX_API_BASE_URL: z.string().default('https://api.minimax.io/v1'),
  /**
   * The path of the chat completion endpoint.
   * MiniMax serves it at /text/chatcompletion_v2; an OpenAI compatible
   * provider serves the same request shape at /chat/completions. The path
   * is configuration so a provider can be swapped without a code change.
   */
  MINIMAX_API_PATH: z.string().default('/text/chatcompletion_v2'),
  MINIMAX_MODEL: z.string().default('MiniMax-M2'),
  MINIMAX_TIMEOUT_MS: z.coerce.number().default(60_000),
  MINIMAX_MAX_RETRIES: z.coerce.number().int().default(2),

  APOLLO_API_KEY: optionalString,
  APOLLO_API_BASE_URL: z.string().default('https://api.apollo.io/api/v1'),
  // The search index of the YC directory. Empty means the index of the app
  // the directory page names.
  YC_ALGOLIA_BASE_URL: z.string().default(''),

  HUNTER_API_KEY: optionalString,
  HUNTER_API_BASE_URL: z.string().default('https://api.hunter.io/v2'),

  TAVILY_API_KEY: optionalString,
  TAVILY_API_BASE_URL: z.string().default('https://api.tavily.com'),
  EXA_API_KEY: optionalString,
  EXA_API_BASE_URL: z.string().default('https://api.exa.ai'),
  FIRECRAWL_API_KEY: optionalString,
  FIRECRAWL_API_BASE_URL: z.string().default('https://api.firecrawl.dev/v1'),

  OPENCORPORATES_API_KEY: optionalString,

  // --- Apify (OPTIONAL, pay-per-event Actors) ---------------------------------
  APIFY_TOKEN: optionalString,
  APIFY_API_BASE_URL: z.string().default('https://api.apify.com/v2'),
  APIFY_MAPS_ACTOR: z.string().default('vortex_data/google-maps'),
  APIFY_LINKEDIN_ACTOR: z.string().default('bebity/linkedin-premium-actor'),
  /** LinkedIn scraping is opt-in and stays off until an operator enables it. */
  APIFY_LINKEDIN_ENABLED: boolFlag(false),
  /** Hard ceiling for everything this deployment spends on Apify. */
  APIFY_BUDGET_USD: z.coerce.number().min(0).default(5),
  /** Per-run ceiling handed to Apify as maxTotalChargeUsd. */
  APIFY_MAX_RUN_CHARGE_USD: z.coerce.number().min(0).default(0.1),
  /** Hard unit caps per run, independent of the budget. */
  APIFY_MAX_PLACES_PER_RUN: z.coerce.number().int().positive().default(50),
  APIFY_MAX_PROFILES_PER_RUN: z.coerce.number().int().positive().default(20),
  /** Published pay-per-event prices, used for the pre-run cost estimate. */
  APIFY_MAPS_PRICE_PER_1000_PLACES: z.coerce.number().min(0).default(0.7),
  APIFY_LINKEDIN_PRICE_PER_1000_PROFILES: z.coerce.number().min(0).default(2.8),
  /**
   * Contact extraction and place details are billed as separate events by the
   * Maps Actor, so they are priced with a conservative multiplier.
   */
  APIFY_MAPS_CONTACT_MULTIPLIER: z.coerce.number().min(1).default(12),
  APIFY_MAPS_DETAILS_MULTIPLIER: z.coerce.number().min(1).default(2),
  /** Extra LinkedIn profile sections are one extra request each. */
  APIFY_LINKEDIN_SECTION_MULTIPLIER: z.coerce.number().min(0).default(1),
  APIFY_MAPS_EXTRACT_CONTACTS: boolFlag(false),
  APIFY_MAPS_EXTRACT_DETAILS: boolFlag(false),
  APIFY_MAPS_LANGUAGES: z.string().default('en'),
  APIFY_LINKEDIN_PROFILE_FIELDS: z.string().default('about,experience,contact'),
  APIFY_RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  APIFY_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),

  // --- Agent Reach (OPTIONAL, a local tool that uses a browser session) --------
  /**
   * Agent Reach gives an agent access to what a plain request cannot reach:
   * job postings, videos, posts behind a login. It is a command line tool
   * that drives a real browser, so it cannot run inside a function. A small
   * worker on the machine that holds the session bridges it.
   */
  AGENT_REACH_ENABLED: boolFlag(false),
  /** The address of the worker, for example http://127.0.0.1:8787 */
  AGENT_REACH_URL: optionalString,
  /**
   * The token of the worker. The worker stands in for a logged in session,
   * so it refuses every request without this token.
   */
  AGENT_REACH_TOKEN: optionalString,
  /** The channels the provider may use. */
  AGENT_REACH_CHANNELS: z.string().default('linkedin,youtube'),
  /** How long one command may take. */
  AGENT_REACH_TIMEOUT_MS: z.coerce.number().int().positive().default(45_000),
  /** How many commands one research run may spend. */
  AGENT_REACH_MAX_REQUESTS_PER_RUN: z.coerce.number().int().positive().default(6),
  /** How many items one channel may return. */
  AGENT_REACH_ITEMS_PER_CHANNEL: z.coerce.number().int().positive().default(5),

  GOOGLE_SHEETS_CLIENT_EMAIL: optionalString,
  GOOGLE_SHEETS_PRIVATE_KEY: optionalString,

  ENRICHMENT_MAX_PAGES: z.coerce.number().int().positive().default(8),
  CRAWL_DELAY_MS: z.coerce.number().int().min(0).default(600),
  /**
   * How long one enrichment job may crawl.
   *
   * A serverless function lives about a minute, so a job that keeps crawling
   * takes the whole function with it. The job stops at its deadline and uses
   * the pages it already has.
   */
  ENRICHMENT_JOB_BUDGET_MS: z.coerce.number().int().positive().default(15_000),
  HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  RESPECT_ROBOTS_TXT: boolFlag(true),
  HTTP_USER_AGENT: z.string().default('OpenGTM/0.1 (+https://github.com/opengtm)'),
  /**
   * How many pages the cache keeps. The whole database is uploaded on every write,
   * and the cache was 11.6 MB of an 18.4 MB database.
   */
  HTTP_CACHE_MAX_ENTRIES: z.coerce.number().int().positive().default(100),
  /**
   * The largest response body that is kept in the cache.
   *
   * The whole database is uploaded to the hosted store on every write, so a few
   * very large pages (a job board API answers with 800 kB) made the upload take
   * longer than the write was allowed to wait, and the work was lost. A body
   * over this size is still served, it is simply not stored.
   */
  HTTP_CACHE_MAX_BODY_CHARS: z.coerce.number().int().positive().default(262_144),

  /** How long the free job board provider may run. */
  JOB_BOARD_BUDGET_MS: z.coerce.number().int().positive().default(25_000),
  /** How many domains the provider may confirm by fetching the page of the company. */
  JOB_BOARD_MAX_VERIFICATIONS: z.coerce.number().int().positive().default(12),
  /** How many companies the provider may look up on Wikidata. */
  JOB_BOARD_MAX_LOOKUPS: z.coerce.number().int().positive().default(15),

  // A serverless function is not a long-lived process, so the polling worker
  // stays off there and the explicit /api/.../run endpoints are used instead.
  WORKER_ENABLED: boolFlag(!isServerless),
  WORKER_POLL_MS: z.coerce.number().int().positive().default(3000),
  /**
   * How many jobs run at the same time.
   *
   * The jobs work on different companies, so different hosts, and the crawl of
   * one does not have to wait for the crawl of the other.
   */
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(3),

  QUAL_WEIGHT_INDUSTRY: z.coerce.number().default(20),
  QUAL_WEIGHT_SIZE: z.coerce.number().default(20),
  QUAL_WEIGHT_GEOGRAPHY: z.coerce.number().default(10),
  QUAL_WEIGHT_REVENUE: z.coerce.number().default(10),
  QUAL_WEIGHT_TECHNOLOGY: z.coerce.number().default(15),
  QUAL_WEIGHT_ROLE: z.coerce.number().default(15),
  QUAL_WEIGHT_BUYING_SIGNAL: z.coerce.number().default(10),
  /**
   * How long a cold start may wait for the hosted database.
   *
   * The wait has to be shorter than the time the platform gives a request
   * that arrives while the application is still loading. A cold start that
   * waits longer than that is answered with 503, the deployment fails its
   * probe and the previous deployment stays live, so a slow store would lock
   * the workspace out for good. The restore is tried three times inside this
   * budget, and an instance that could not restore never uploads, so the
   * stored workspace is never lost.
   */
  RESTORE_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
  // --- Part 2: research, signals and outreach ---------------------------------
  RESEARCH_MAX_ITEMS: z.coerce.number().int().positive().default(25),
  RESEARCH_MAX_PAGES: z.coerce.number().int().positive().default(6),
  RESEARCH_MAX_REQUESTS_PER_LEAD: z.coerce.number().int().positive().default(12),
  OUTREACH_MAX_RESEARCH_AGE_DAYS: z.coerce.number().int().positive().default(30),
  OUTREACH_MIN_WORDS: z.coerce.number().int().positive().default(40),
  OUTREACH_MAX_WORDS: z.coerce.number().int().positive().default(150),
  OUTREACH_APPROVAL_REQUIRED: boolFlag(true),

  QUAL_QUALIFIED_THRESHOLD: z.coerce.number().default(80),
  QUAL_REVIEW_THRESHOLD: z.coerce.number().default(60),
});

export const env = schema.parse(process.env);

/** Which optional integrations have credentials configured. */
export const providerStatus = {
  minimax: Boolean(env.MINIMAX_API_KEY),
  apollo: Boolean(env.APOLLO_API_KEY),
  hunter: Boolean(env.HUNTER_API_KEY),
  tavily: Boolean(env.TAVILY_API_KEY),
  exa: Boolean(env.EXA_API_KEY),
  firecrawl: Boolean(env.FIRECRAWL_API_KEY),
  opencorporates: Boolean(env.OPENCORPORATES_API_KEY),
  apify: Boolean(env.APIFY_TOKEN),
  google_maps_apify: Boolean(env.APIFY_TOKEN),
  linkedin_apify: Boolean(env.APIFY_TOKEN) && env.APIFY_LINKEDIN_ENABLED,
  googleSheets: Boolean(env.GOOGLE_SHEETS_CLIENT_EMAIL && env.GOOGLE_SHEETS_PRIVATE_KEY),
  wikidata: true,
  wikipedia: true,
  wappalyzer: true,
  dns: true,
};

export type ProviderStatus = typeof providerStatus;
