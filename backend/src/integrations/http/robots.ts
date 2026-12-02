import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from './client.js';

const log = logger.child('robots');

interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelay: number | null;
}

const robotsCache = new Map<string, { rules: RobotsRules; fetchedAt: number }>();
const ROBOTS_TTL_MS = 6 * 60 * 60 * 1000;

function parseRobots(text: string): RobotsRules {
  const lines = text.split(/\r?\n/);
  const groups: { agents: string[]; allow: string[]; disallow: string[]; crawlDelay: number | null }[] = [];
  let current: (typeof groups)[number] | null = null;
  let expectingAgent = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!current || !expectingAgent) {
        current = { agents: [], allow: [], disallow: [], crawlDelay: null };
        groups.push(current);
        expectingAgent = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    expectingAgent = false;
    if (!current) continue;
    if (field === 'disallow') {
      if (value) current.disallow.push(value);
      else current.allow.push('/');
    } else if (field === 'allow') {
      if (value) current.allow.push(value);
    } else if (field === 'crawl-delay') {
      const delay = Number(value);
      if (Number.isFinite(delay)) current.crawlDelay = delay;
    }
  }

  const ourToken = env.HTTP_USER_AGENT.toLowerCase().split('/')[0] ?? 'opengtm';
  const specific = groups.find((g) => g.agents.some((a) => a !== '*' && ourToken.includes(a)));
  const wildcard = groups.find((g) => g.agents.includes('*'));
  const chosen = specific ?? wildcard;
  if (!chosen) return { allow: ['/'], disallow: [], crawlDelay: null };
  return { allow: chosen.allow, disallow: chosen.disallow, crawlDelay: chosen.crawlDelay };
}

function ruleMatches(rule: string, pathname: string): boolean {
  if (!rule) return false;
  const anchoredEnd = rule.endsWith('$');
  const cleaned = anchoredEnd ? rule.slice(0, -1) : rule;
  const pattern = cleaned
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  try {
    const re = new RegExp('^' + pattern);
    return re.test(pathname);
  } catch {
    return pathname.startsWith(cleaned);
  }
}

async function loadRules(origin: string): Promise<RobotsRules> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL_MS) return cached.rules;
  try {
    const res = await httpRequest({
      provider: 'robots',
      operation: 'robots.txt',
      url: origin + '/robots.txt',
      timeoutMs: 8000,
      retries: 1,
      cacheTtlMs: ROBOTS_TTL_MS,
      respectRobots: false,
    });
    const rules = res.ok ? parseRobots(res.body) : { allow: ['/'], disallow: [] as string[], crawlDelay: null };
    robotsCache.set(origin, { rules, fetchedAt: Date.now() });
    return rules;
  } catch (err) {
    // A missing or unreachable robots.txt is treated as "no restrictions".
    log.debug('robots.txt unavailable', { origin, err: String(err) });
    const rules: RobotsRules = { allow: ['/'], disallow: [], crawlDelay: null };
    robotsCache.set(origin, { rules, fetchedAt: Date.now() });
    return rules;
  }
}

export async function isAllowedByRobots(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const rules = await loadRules(parsed.origin);
  const pathname = parsed.pathname || '/';

  let disallowed: string | null = null;
  let allowed: string | null = null;
  for (const rule of rules.disallow) {
    if (ruleMatches(rule, pathname) && (!disallowed || rule.length > disallowed.length)) disallowed = rule;
  }
  for (const rule of rules.allow) {
    if (ruleMatches(rule, pathname) && (!allowed || rule.length > allowed.length)) allowed = rule;
  }
  if (allowed && (!disallowed || allowed.length >= disallowed.length)) return true;
  return disallowed === null;
}
