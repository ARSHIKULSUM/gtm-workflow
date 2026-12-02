import { env } from '../../config/env.js';
import { httpRequest } from '../http/client.js';
import { IntegrationError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { sleep } from '../../utils/time.js';
import { TERMINAL_RUN_STATUSES, type ApifyAccountLimits, type ApifyMonthlyUsage, type ApifyRunRecord } from './types.js';

const log = logger.child('apify');

export interface ApifyClientOptions {
  token?: string | null;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface StartRunOptions {
  /** Platform enforced ceiling for this run. The Actor is stopped at this price. */
  maxTotalChargeUsd: number;
  /** How long the API should wait for the run before answering (max 60s). */
  waitForFinishSeconds?: number;
}

export interface DatasetPage {
  items: Record<string, unknown>[];
  total: number;
}

function authError(message: string, statusCode: number): IntegrationError {
  return new IntegrationError({ provider: 'apify', message, statusCode, retryable: false });
}

/** Apify expects "owner~actor-name" inside the URL path. */
export function toActorPathId(actor: string): string {
  return actor.trim().split('/').join('~');
}

export class ApifyClient {
  private readonly token: string | null;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: ApifyClientOptions = {}) {
    this.token = options.token ?? env.APIFY_TOKEN ?? null;
    this.baseUrl = (options.baseUrl ?? env.APIFY_API_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? env.HTTP_TIMEOUT_MS;
  }

  isConfigured(): boolean {
    return Boolean(this.token);
  }

  private headers(): Record<string, string> {
    if (!this.token) {
      throw authError('APIFY_TOKEN is not configured', 401);
    }
    return { Authorization: 'Bearer ' + this.token };
  }

  private async request<T>(
    operation: string,
    url: string,
    init: { method: 'GET' | 'POST'; body?: unknown } = { method: 'GET' },
  ): Promise<T> {
    const res = await httpRequest({
      provider: 'apify',
      operation,
      url,
      method: init.method,
      headers: this.headers(),
      body: init.body as Record<string, unknown> | undefined,
      timeoutMs: this.timeoutMs,
      retries: init.method === 'POST' ? 1 : 2,
      cacheTtlMs: 0,
      // An authenticated JSON API - robots.txt does not apply.
      respectRobots: false,
      minDelayMs: 200,
    });

    if (!res.ok) {
      if (res.status === 401) throw authError('Apify rejected the token (401). Check APIFY_TOKEN.', 401);
      if (res.status === 402) {
        throw authError(
          'Apify refused the request (402). The account has no usable credit for this Actor.',
          402,
        );
      }
      if (res.status === 404) throw authError('Apify resource not found (404): ' + url, 404);
      throw new IntegrationError({
        provider: 'apify',
        message: 'Apify request failed with status ' + res.status + ': ' + url,
        statusCode: res.status,
        retryable: res.status === 429 || res.status >= 500,
        detail: res.body.slice(0, 500),
      });
    }

    try {
      return JSON.parse(res.body) as T;
    } catch (err) {
      throw new IntegrationError({
        provider: 'apify',
        message: 'Apify returned a response that is not valid JSON',
        retryable: false,
        detail: String(err),
      });
    }
  }

  /** Start an Actor run. The charge ceiling is enforced by the platform. */
  async startRun(
    actorId: string,
    input: Record<string, unknown>,
    options: StartRunOptions,
  ): Promise<ApifyRunRecord> {
    const params = new URLSearchParams();
    params.set('maxTotalChargeUsd', String(options.maxTotalChargeUsd));
    if (options.waitForFinishSeconds) {
      params.set('waitForFinish', String(Math.min(60, Math.max(1, Math.floor(options.waitForFinishSeconds)))));
    }
    const url = this.baseUrl + '/acts/' + encodeURIComponent(toActorPathId(actorId)) + '/runs?' + params.toString();
    const payload = await this.request<{ data: ApifyRunRecord }>('start-run', url, { method: 'POST', body: input });
    log.info('actor run started', { actorId, runId: payload.data?.id, maxTotalChargeUsd: options.maxTotalChargeUsd });
    return payload.data;
  }

  async getRun(runId: string): Promise<ApifyRunRecord> {
    const payload = await this.request<{ data: ApifyRunRecord }>('get-run', this.baseUrl + '/actor-runs/' + encodeURIComponent(runId));
    return payload.data;
  }

  /** Poll the run until it reaches a terminal state or the timeout expires. */
  async waitForRun(runId: string, options: { timeoutMs?: number; pollIntervalMs?: number } = {}): Promise<ApifyRunRecord> {
    const timeoutMs = options.timeoutMs ?? env.APIFY_RUN_TIMEOUT_MS;
    const pollIntervalMs = options.pollIntervalMs ?? env.APIFY_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;
    let run: ApifyRunRecord | undefined;
    let polls = 0;

    while (Date.now() < deadline) {
      run = await this.getRun(runId);
      polls += 1;
      if (TERMINAL_RUN_STATUSES.includes(run.status)) return run;
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())));
    }

    throw new IntegrationError({
      provider: 'apify',
      message: 'Apify run ' + runId + ' did not finish within ' + timeoutMs + 'ms (last status: ' + (run?.status ?? 'unknown') + ')',
      retryable: true,
    });
  }

  async getDatasetItems(
    datasetId: string,
    options: { limit?: number; offset?: number } = {},
  ): Promise<DatasetPage> {
    const params = new URLSearchParams();
    params.set('format', 'json');
    params.set('clean', '1');
    params.set('skipHidden', '1');
    if (options.limit) params.set('limit', String(options.limit));
    if (options.offset) params.set('offset', String(options.offset));
    const url = this.baseUrl + '/datasets/' + encodeURIComponent(datasetId) + '/items?' + params.toString();
    const payload = await this.request<{ data: Record<string, unknown>[]; total?: number }>('dataset-items', url);
    const items = Array.isArray(payload.data) ? payload.data : [];
    return { items, total: payload.total ?? items.length };
  }

  /** Amount already spent by this account in the current monthly usage cycle. */
  async getMonthlyUsage(): Promise<ApifyMonthlyUsage> {
    const payload = await this.request<{ data: ApifyMonthlyUsage }>('monthly-usage', this.baseUrl + '/users/me/usage/monthly');
    return payload.data;
  }

  /** Platform limits of this account, including the monthly usage ceiling. */
  async getLimits(): Promise<ApifyAccountLimits> {
    const payload = await this.request<{ data: { limits?: ApifyAccountLimits } }>('account-limits', this.baseUrl + '/users/me/limits');
    return payload.data?.limits ?? {};
  }

  /**
   * Best effort snapshot of the remaining platform credit. Returns null when the
   * account does not expose the information - the value is never guessed.
   */
  async getRemainingPlatformCredit(): Promise<{ usedUsd: number; limitUsd: number; remainingUsd: number } | null> {
    try {
      const [usage, limits] = await Promise.all([this.getMonthlyUsage(), this.getLimits()]);
      const used = usage.totalUsageCreditsUsdAfterVolumeDiscount;
      const limit = limits.maxMonthlyUsageUsd;
      if (typeof used !== 'number' || typeof limit !== 'number') return null;
      return { usedUsd: used, limitUsd: limit, remainingUsd: Math.max(0, limit - used) };
    } catch (err) {
      log.warn('could not read apify account credit', { err: String(err) });
      return null;
    }
  }
}

let shared: ApifyClient | null = null;

export function apifyClient(): ApifyClient {
  if (!shared) shared = new ApifyClient();
  return shared;
}
