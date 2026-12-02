import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';

const log = logger.child('hunter');

export function isHunterAvailable(): boolean {
  return Boolean(env.HUNTER_API_KEY);
}

export interface HunterEmail {
  email: string;
  type: string;
  confidence: number;
  source: string;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
}

export interface HunterVerification {
  status: string;
  score: number;
  regexp: boolean;
  gibberish: boolean;
  disposable: boolean;
  webmail: boolean;
  mx_records: boolean;
  smtp_server: boolean;
}

async function get(path: string, params: Record<string, string>): Promise<any> {
  const query = new URLSearchParams(Object.assign({}, params, { api_key: env.HUNTER_API_KEY || '' })).toString();
  const url = env.HUNTER_API_BASE_URL + path + '?' + query;
  const res = await httpRequest({
    provider: 'hunter',
    operation: path,
    url,
    timeoutMs: 20_000,
    retries: 2,
    cacheTtlMs: 24 * 60 * 60 * 1000,
    respectRobots: false,
  });
  if (!res.ok) {
    log.warn('hunter request failed', { path: path, status: res.status });
    return null;
  }
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

export async function domainEmailSearch(domain: string): Promise<HunterEmail[]> {
  if (!isHunterAvailable()) return [];
  const data = await get('/domain-search', { domain: domain, limit: '20' });
  const emails = (data && data.data && data.data.emails) || [];
  return emails.map((e: any) => ({
    email: e.value as string,
    type: e.type as string,
    confidence: e.confidence as number,
    source: (e.sources || []).map((s: any) => s.domain).join(', '),
    firstName: e.first_name || null,
    lastName: e.last_name || null,
    position: e.position || null,
  }));
}

export async function verifyEmailWithHunter(email: string): Promise<HunterVerification | null> {
  if (!isHunterAvailable()) return null;
  const data = await get('/email-verifier', { email: email });
  const result = data && data.data;
  if (!result) return null;
  return {
    status: result.status,
    score: result.score,
    regexp: result.regexp,
    gibberish: result.gibberish,
    disposable: result.disposable,
    webmail: result.webmail,
    mx_records: result.mx_records,
    smtp_server: result.smtp_server,
  };
}
