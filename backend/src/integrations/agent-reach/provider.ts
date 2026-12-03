import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { companyMatches, mentionsCompany } from '../../utils/company.js';
import { isAgentReachEnabled, runAgentReach } from './client.js';
import { AGENT_REACH_PUBLIC_SOURCE, AGENT_REACH_SOURCE, type AgentReachEnvelope } from './types.js';
import type {
  ResearchOptions,
  ResearchProvider,
  ResearchSourceItem,
  ResearchSourceType,
  ResearchTarget,
} from '../research/types.js';

const log = logger.child('agent-reach');

/**
 * What each channel is asked for.
 *
 * The arguments are written the way the Agent Reach command line expects: the
 * required argument first, the optional ones after it as "--name value".
 */
interface ChannelPlan {
  channel: string;
  action: string;
  sourceType: ResearchSourceType;
  build: (target: ResearchTarget, limit: number) => string[];
  /**
   * True when Agent Reach knows a public route for this channel.
   *
   * A public route reads pages that need no login. It is the fallback for a
   * channel whose browser session is missing: the evidence is weaker and the
   * scope is narrower, but the run keeps its signal instead of losing it.
   */
  publicRoute: boolean;
  /**
   * True when the browser session of a person is needed for the full result.
   *
   * A channel that needs a session can still answer from its public route.
   */
  sessionRequired: boolean;
  note: string;
}

function place(target: ResearchTarget): string | null {
  const value = (target.companyLocation ?? target.contactLocation ?? '').trim();
  if (value.length < 2 || value.length > 80) return null;
  return value;
}

const PLANS: Record<string, ChannelPlan> = {
  linkedin: {
    channel: 'linkedin',
    action: 'jobs',
    sourceType: 'job',
    build: (target, limit) => {
      const args = [target.companyName];
      const where = place(target);
      if (where) args.push('--location', where);
      args.push('--limit', String(limit));
      return args;
    },
    sessionRequired: true,
    publicRoute: true,
    note: 'Job postings of the company. Two revenue-facing roles are a hiring signal.',
  },
  boss: {
    channel: 'boss',
    action: 'search',
    sourceType: 'job',
    build: (target, limit) => {
      const args = [target.companyName];
      const where = place(target);
      if (where) args.push('--city', where);
      args.push('--limit', String(limit));
      return args;
    },
    sessionRequired: true,
    publicRoute: true,
    note: 'Job postings from a job board that needs a browser session.',
  },
  youtube: {
    channel: 'youtube',
    action: 'search',
    sourceType: 'web',
    build: (target, limit) => [target.companyName, '--limit', String(limit)],
    sessionRequired: false,
    publicRoute: false,
    note: 'Videos and talks about the company, such as a founder on a podcast.',
  },
  reddit: {
    channel: 'reddit',
    action: 'search',
    sourceType: 'web',
    build: (target, limit) => [target.companyName, '--limit', String(limit)],
    sessionRequired: true,
    publicRoute: true,
    note: 'Posts that mention the company.',
  },
  twitter: {
    channel: 'twitter',
    action: 'search',
    sourceType: 'web',
    build: (target, limit) => [target.companyName, '--limit', String(limit)],
    sessionRequired: true,
    publicRoute: true,
    note: 'Posts that mention the company. Experimental channel.',
  },
  xiaohongshu: {
    channel: 'xiaohongshu',
    action: 'search',
    sourceType: 'web',
    build: (target, limit) => [target.companyName, '--limit', String(limit)],
    sessionRequired: true,
    publicRoute: true,
    note: 'Notes that mention the company. Needs a login.',
  },
  github: {
    channel: 'github',
    action: 'search',
    sourceType: 'web',
    build: (target, limit) => [target.companyName, '--limit', String(limit)],
    sessionRequired: false,
    publicRoute: false,
    note: 'Repositories of the company. A new repository is an engineering signal.',
  },
};

/**
 * The error codes that mean the session route cannot work right now.
 *
 * NEED_LOGIN is a missing login, NEED_SETUP is a missing browser. Both leave
 * the channel unusable, and both are fixed by reading the same pages without
 * a session.
 */
const PUBLIC_ROUTE_FALLBACK_CODES = new Set(['NEED_LOGIN', 'NEED_SETUP']);

/**
 * The arguments that ask a channel for its public route.
 *
 * Agent Reach reads the same pages without a login when the route is asked
 * for explicitly. The evidence is public, so no account is involved.
 */
function publicRouteArgs(args: string[]): string[] {
  return [...args, '--backend', 'public-web'];
}

/** Every channel the provider knows. */
export function agentReachChannelIds(): string[] {
  return Object.keys(PLANS);
}

/** The channels the operator turned on. */
export function enabledAgentReachChannels(): string[] {
  return (env.AGENT_REACH_CHANNELS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value && value in PLANS);
}

/**
 * The raw upstream row of an item.
 *
 * The tool maps every item onto the same few fields and keeps the upstream
 * row under `raw`. Fields that the mapping does not carry, such as the
 * company of a job posting, are only there.
 */
function rawRow(record: Record<string, unknown>): Record<string, unknown> {
  const raw = record.raw;
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

/**
 * The first value that is present, from a list of field names.
 *
 * The item itself is asked first, then the raw row it keeps.
 */
function pick(record: Record<string, unknown>, fields: string[]): string | null {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  const raw = rawRow(record);
  for (const field of fields) {
    const value = raw[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

const JOB_TITLE_FIELDS = ['title', 'position', 'jobTitle', 'job_title', 'role', 'name'];
const JOB_URL_FIELDS = ['url', 'link', 'jobUrl', 'job_url', 'href', 'applyUrl', 'apply_url'];
const WEB_TITLE_FIELDS = ['title', 'name', 'videoTitle', 'video_title', 'full_name', 'repo'];
const WEB_URL_FIELDS = ['url', 'link', 'href', 'webUrl', 'web_url', 'html_url', 'permalink'];
const TEXT_FIELDS = ['description', 'snippet', 'text', 'summary', 'excerpt', 'content', 'body'];
const COMPANY_FIELDS = [
  'company', 'companyName', 'company_name', 'employer', 'organization', 'organisation', 'org',
];
const DATE_FIELDS = [
  'postedAt', 'posted_at', 'publishedAt', 'published_at', 'listedAt', 'listed_at',
  'listed', 'datePosted', 'datePostedFormatted', 'date', 'createdAt', 'created_at',
];

/** A URL that the item does not give as a field but that can be built. */
function syntheticUrl(record: Record<string, unknown>, plan: ChannelPlan): string | null {
  if (plan.channel === 'youtube') {
    const id = pick(record, ['videoId', 'video_id', 'id', 'bvid']);
    if (id) return 'https://www.youtube.com/watch?v=' + id;
  }
  if (plan.channel === 'github') {
    const full = pick(record, ['full_name', 'fullName']);
    if (full) return 'https://github.com/' + full;
  }
  return null;
}

/**
 * A publication date, when the item gives one that can be read.
 *
 * A date that cannot be read stays missing: the recency of a signal is only
 * as good as the date behind it.
 */
function normalizeDate(value: string | null): string | null {
  if (!value) return null;
  const text = value.trim();
  if (/^\d{9,13}$/.test(text)) {
    const number = Number(text);
    const date = new Date(text.length > 10 ? number : number * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * True when a job posting belongs to the company that was searched.
 *
 * A posting that names another company would turn into a false hiring
 * signal, so it is dropped. When the source does not report a company at
 * all, the posting is only kept when the text names the company itself.
 */
function belongsToCompany(
  record: Record<string, unknown>,
  target: ResearchTarget,
  titleOnly: boolean = false,
): boolean {
  const company = pick(record, COMPANY_FIELDS);
  const title = pick(record, JOB_TITLE_FIELDS) ?? '';
  // A public search returns postings of many companies, and the body of a
  // posting may mention the searched name in passing. Such a posting is
  // only kept when its title names the company, and a company that is
  // reported must not contradict the title.
  if (titleOnly) {
    if (!mentionsCompany(title, target.companyName)) return false;
    return company ? companyMatches(company, target.companyName) : true;
  }
  if (company) return companyMatches(company, target.companyName);
  const haystack = title + ' ' + (pick(record, TEXT_FIELDS) ?? '');
  return mentionsCompany(haystack, target.companyName);
}

/**
 * Turn one item of a channel into a source.
 *
 * The shape of an item is the shape of the tool behind it, so every field is
 * looked up under the names that tool is known to use. An item without a URL
 * is dropped: evidence that cannot be opened cannot be checked.
 */
export function toSource(
  item: unknown,
  plan: ChannelPlan,
  target: ResearchTarget,
  providerId: string = AGENT_REACH_SOURCE,
  options: { titleOnlyCompanyCheck?: boolean } = {},
): ResearchSourceItem | null {
  if (!item || typeof item !== 'object') return null;
  const record = item as Record<string, unknown>;
  const isJob = plan.sourceType === 'job';
  const title = pick(record, isJob ? JOB_TITLE_FIELDS : WEB_TITLE_FIELDS);
  const url = pick(record, isJob ? JOB_URL_FIELDS : WEB_URL_FIELDS) ?? syntheticUrl(record, plan);
  if (!url) return null;
  if (isJob && !belongsToCompany(record, target, options.titleOnlyCompanyCheck)) return null;
  const snippet = pick(record, TEXT_FIELDS);
  const text = (title ?? '') + ' ' + (snippet ?? '');
  return {
    provider: providerId,
    sourceType: plan.sourceType,
    title,
    url,
    publishedAt: normalizeDate(pick(record, DATE_FIELDS)),
    snippet: snippet ? snippet.slice(0, 600) : null,
    relevance: mentionsCompany(text, target.companyName) ? 0.7 : 0.4,
    isPersonLevel: false,
  };
}

/** The plan of a channel, for the status and the tests. */
export function agentReachPlan(id: string): ChannelPlan | null {
  return PLANS[id] ?? null;
}

/**
 * Buying signals from the channels the operator turned on.
 *
 * The provider is a research provider like any other: what it finds becomes
 * evidence, and the signal engine decides what that evidence means. Nothing
 * here writes a signal of its own.
 */
export class AgentReachResearchProvider implements ResearchProvider {
  readonly name = AGENT_REACH_SOURCE;
  readonly configured: boolean;
  readonly requiresKey = null;
  readonly note =
    'Collects evidence with Agent Reach, a local tool that uses a browser session: ' +
    'job postings, videos, posts and repositories. Opt-in, and every item is kept with its own source id.';

  constructor() {
    this.configured = isAgentReachEnabled();
  }

  async collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]> {
    if (!this.configured) return [];
    const sources: ResearchSourceItem[] = [];
    const seen = new Set<string>();
    let requests = 0;
    const limit = Math.max(1, Math.min(options.maxItems, env.AGENT_REACH_ITEMS_PER_CHANNEL));

    for (const id of enabledAgentReachChannels()) {
      if (requests >= env.AGENT_REACH_MAX_REQUESTS_PER_RUN) {
        log.warn('the request limit of this run was reached', {
          limit: env.AGENT_REACH_MAX_REQUESTS_PER_RUN,
        });
        break;
      }
      if (sources.length >= options.maxItems) break;
      const plan = PLANS[id];
      if (!plan) continue;
      requests += 1;
      let envelope: AgentReachEnvelope;
      try {
        envelope = await runAgentReach({
          channel: plan.channel,
          action: plan.action,
          args: plan.build(target, limit),
        });
      } catch (error) {
        log.warn('the Agent Reach worker could not be reached', { channel: id, err: String(error) });
        continue;
      }
      if (!envelope.ok) {
        const code = envelope.error?.code ?? 'unknown';
        // The session route cannot work: a login is missing or the browser
        // is not set up. The same pages can be read without a session, so
        // the channel is asked again over its public route instead of being
        // dropped. No account is involved in that route.
        const room = requests < env.AGENT_REACH_MAX_REQUESTS_PER_RUN;
        if (plan.publicRoute && room && PUBLIC_ROUTE_FALLBACK_CODES.has(code)) {
          requests += 1;
          log.info('the session route is unavailable, the public route is used', {
            channel: id,
            code,
          });
          try {
            envelope = await runAgentReach({
              channel: plan.channel,
              action: plan.action,
              args: publicRouteArgs(plan.build(target, limit)),
            });
          } catch (error) {
            log.warn('the public route could not be reached', { channel: id, err: String(error) });
            continue;
          }
        }
      }
      // The envelope says which route answered: a public route is read
      // without an account, so those items are stored apart.
      const usedPublicRoute = envelope.backend === 'public-web';
      if (!envelope.ok) {
        log.warn('the Agent Reach channel did not answer', {
          channel: id,
          code: envelope.error?.code ?? 'unknown',
          message: envelope.error?.message ?? '',
        });
        continue;
      }
      let mapped = 0;
      let dropped = 0;
      // An item that was read over the public route was never behind an
      // account, so it is stored under its own source id.
      const sourceId = usedPublicRoute ? AGENT_REACH_PUBLIC_SOURCE : AGENT_REACH_SOURCE;
      for (const item of envelope.items) {
        const source = toSource(item, plan, target, sourceId, { titleOnlyCompanyCheck: usedPublicRoute });
        if (!source) {
          dropped += 1;
          continue;
        }
        if (seen.has(source.url)) continue;
        seen.add(source.url);
        sources.push(source);
        mapped += 1;
      }
      log.info('the Agent Reach channel answered', {
        channel: id,
        items: envelope.items.length,
        mapped,
        dropped,
        route: usedPublicRoute ? 'public' : 'session',
      });
    }
    return sources.slice(0, options.maxItems);
  }
}
