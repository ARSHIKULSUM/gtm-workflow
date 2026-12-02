import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { sqlite } from '../../database/client.js';
import { IntegrationError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { sleep } from '../../utils/time.js';
import { isAllowedByRobots } from './robots.js';

const log = logger.child('http');

export interface HttpRequestOptions {
  provider: string;
  operation: string;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  timeoutMs?: number;
  retries?: number;
  cacheTtlMs?: number;
  respectRobots?: boolean;
  /** Minimum delay between two requests to the same host (rate limiting). */
  minDelayMs?: number;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  body: string;
  headers: Record<string, string>;
  url: string;
  fromCache: boolean;
  latencyMs: number;
}

const hostNextAllowed = new Map<string, number>();

function cacheKey(options: HttpRequestOptions): string {
  const body = options.body === undefined ? '' : JSON.stringify(options.body);
  return crypto
    .createHash('sha1')
    .update(`${options.method ?? 'GET'}|${options.url}|${body}`)
    .digest('hex');
}

function readCache(key: string): { body: string; headers: Record<string, string>; status: number } | null {
  try {
    const row = sqlite
      .prepare('SELECT body, content_type, status, expires_at FROM http_cache WHERE cache_key = ?')
      .get(key) as { body: string | null; content_type: string | null; status: number; expires_at: string } | undefined;
    if (!row) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) {
      sqlite.prepare('DELETE FROM http_cache WHERE cache_key = ?').run(key);
      return null;
    }
    let headers: Record<string, string> = {};
    try {
      headers = JSON.parse(row.content_type ?? '{}') as Record<string, string>;
    } catch {
      headers = {};
    }
    return { body: row.body ?? '', headers, status: row.status };
  } catch {
    return null;
  }
}

function writeCache(key: string, url: string, status: number, headers: Record<string, string>, body: string, ttlMs: number): void {
  try {
    sqlite
      .prepare(
        'INSERT OR REPLACE INTO http_cache (id, cache_key, url, status, content_type, body, fetched_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        crypto.randomUUID(),
        key,
        url,
        status,
        JSON.stringify(headers),
        body,
        new Date().toISOString(),
        new Date(Date.now() + ttlMs).toISOString(),
      );
  } catch (err) {
    log.warn('cache write failed', { err: String(err) });
  }
}

function recordUsage(options: HttpRequestOptions, status: number, latencyMs: number, cached: boolean, success: boolean, note?: string): void {
  try {
    sqlite
      .prepare(
        'INSERT INTO provider_usage (id, provider, operation, success, status_code, latency_ms, cached, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        crypto.randomUUID(),
        options.provider,
        options.operation,
        success ? 1 : 0,
        status,
        Math.round(latencyMs),
        cached ? 1 : 0,
        note ?? null,
        new Date().toISOString(),
      );
  } catch {
    // usage tracking must never break a request
  }
}

async function respectHostDelay(url: string, minDelayMs: number): Promise<void> {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return;
  }
  if (minDelayMs <= 0) return;
  const next = hostNextAllowed.get(host) ?? 0;
  const wait = next - Date.now();
  if (wait > 0) await sleep(wait);
  hostNextAllowed.set(host, Date.now() + minDelayMs);
}

function shouldRetry(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

export async function httpRequest(options: HttpRequestOptions): Promise<HttpResponse> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? env.HTTP_TIMEOUT_MS;
  const maxRetries = options.retries ?? 2;
  const cacheTtl = options.cacheTtlMs ?? 0;
  const key = cacheKey(options);

  if (cacheTtl > 0 && method === 'GET') {
    const cached = readCache(key);
    if (cached) {
      recordUsage(options, cached.status, 0, true, true);
      return { ok: cached.status >= 200 && cached.status < 300, status: cached.status, body: cached.body, headers: cached.headers, url: options.url, fromCache: true, latencyMs: 0 };
    }
  }

  if (options.respectRobots !== false && env.RESPECT_ROBOTS_TXT) {
    const allowed = await isAllowedByRobots(options.url);
    if (!allowed) {
      recordUsage(options, 403, 0, false, false);
      throw new IntegrationError({ provider: options.provider, message: `Blocked by robots.txt: ${options.url}`, statusCode: 403, retryable: false });
    }
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    await respectHostDelay(options.url, options.minDelayMs ?? 0);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      const headers: Record<string, string> = {
        'User-Agent': env.HTTP_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        // Wikimedia APIs require a descriptive agent with contact information.
        'Api-User-Agent': env.HTTP_USER_AGENT,
        ...(options.headers ?? {}),
      };
      let body: string | undefined;
      if (options.body !== undefined) {
        body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
        headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      }
      const res = await fetch(options.url, { method, headers, body, signal: controller.signal, redirect: 'follow' });
      const text = await res.text();
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((value, name) => {
        resHeaders[name] = value;
      });
      const latency = Date.now() - started;
      const ok = res.status >= 200 && res.status < 300;
      if (!ok && shouldRetry(res.status) && attempt < maxRetries) {
        const retryAfter = Number(resHeaders['retry-after']);
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : 500 * 2 ** attempt + Math.floor(Math.random() * 250);
        log.warn('retrying request', { url: options.url, status: res.status, attempt });
        await sleep(backoff);
        continue;
      }
      recordUsage(options, res.status, latency, false, ok, res.status === 404 ? 'resource not found' : undefined);
      if (cacheTtl > 0 && method === 'GET' && ok) {
        writeCache(key, options.url, res.status, resHeaders, text, cacheTtl);
      }
      return { ok, status: res.status, body: text, headers: resHeaders, url: res.url || options.url, fromCache: false, latencyMs: latency };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const backoff = 500 * 2 ** attempt + Math.floor(Math.random() * 250);
        await sleep(backoff);
        continue;
      }
      recordUsage(options, 0, Date.now() - started, false, false);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new IntegrationError({
    provider: options.provider,
    message: `Request failed: ${options.url} (${lastError instanceof Error ? lastError.message : String(lastError)})`,
    retryable: false,
    detail: String(lastError),
  });
}
