import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { IntegrationError } from '../../utils/errors.js';
import type { AgentReachEnvelope, AgentReachHealth, AgentReachRequest } from './types.js';

const log = logger.child('agent-reach');

/**
 * The address of the Agent Reach worker.
 *
 * The worker holds a browser session, so it runs on a machine the operator
 * controls and is reached over the network from the backend.
 */
export function agentReachUrl(): string | null {
  const raw = (env.AGENT_REACH_URL ?? '').trim();
  return raw ? raw.replace(/\/+$/, '') : null;
}

/** True when the operator turned the provider on and gave it a worker. */
export function isAgentReachEnabled(): boolean {
  return Boolean(env.AGENT_REACH_ENABLED && agentReachUrl());
}

function fail(message: string, detail?: string): IntegrationError {
  return new IntegrationError({ provider: 'agent_reach', message, detail, retryable: false });
}

/**
 * The headers of a request to the worker.
 *
 * The worker stands in for a logged in session and refuses every request
 * that does not carry its token.
 */
function headers(): Record<string, string> {
  const out: Record<string, string> = { 'content-type': 'application/json' };
  const token = (env.AGENT_REACH_TOKEN ?? '').trim();
  if (token) out.authorization = 'Bearer ' + token;
  return out;
}

/**
 * Run one Agent Reach command through the worker.
 *
 * The worker answers with the Agent Reach envelope even when the command
 * failed, so the error code (NEED_LOGIN, RATE_LIMITED, ...) reaches the
 * caller instead of being flattened into "the request failed".
 */
export async function runAgentReach(request: AgentReachRequest): Promise<AgentReachEnvelope> {
  const base = agentReachUrl();
  if (!base) throw fail('AGENT_REACH_URL is not set');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.AGENT_REACH_TIMEOUT_MS);
  try {
    const res = await fetch(base + '/reach', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) {
        throw fail(
          'the Agent Reach worker refused the request: the token does not match',
          'Set AGENT_REACH_TOKEN to the token the worker printed at startup.',
        );
      }
      throw fail('the Agent Reach worker answered with ' + res.status, text.slice(0, 300));
    }
    let payload: AgentReachEnvelope;
    try {
      payload = JSON.parse(text) as AgentReachEnvelope;
    } catch {
      throw fail('the Agent Reach worker answered with something that is not JSON', text.slice(0, 300));
    }
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) {
      throw fail('the Agent Reach worker answered with an unexpected body');
    }
    return payload;
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('aborted')) {
      throw fail('the Agent Reach worker did not answer within ' + env.AGENT_REACH_TIMEOUT_MS + 'ms');
    }
    throw fail('the Agent Reach worker could not be reached', message);
  } finally {
    clearTimeout(timer);
  }
}

/** Ask the worker how it is doing. */
export async function agentReachHealth(): Promise<AgentReachHealth> {
  const base = agentReachUrl();
  if (!base) {
    return { ok: false, version: null, channels: [], requests: 0, lastError: 'AGENT_REACH_URL is not set' };
  }
  try {
    const res = await fetch(base + '/health', { headers: headers() });
    if (!res.ok) {
      return { ok: false, version: null, channels: [], requests: 0, lastError: 'HTTP ' + res.status };
    }
    return (await res.json()) as AgentReachHealth;
  } catch (error) {
    return {
      ok: false,
      version: null,
      channels: [],
      requests: 0,
      lastError: error instanceof Error ? error.message : String(error),
    };
  }
}
