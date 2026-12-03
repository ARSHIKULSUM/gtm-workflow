/**
 * The contract between the backend and the Agent Reach worker.
 *
 * Agent Reach is a command line tool that drives a real browser and uses the
 * sessions of the person who logged in. It therefore cannot run inside a
 * serverless function: it needs a machine with Chrome, the Agent Reach
 * browser and the logins.
 *
 * A small worker runs on that machine and exposes the tool over HTTP. The
 * worker forwards the Agent Reach envelope unchanged:
 *
 *   {schema_version, ok, channel, action, backend, items, meta, error}
 *
 * Every source that comes out of it is labelled with the source id of this
 * provider, so the evidence can be traced back to where it was collected.
 */

import type { ResearchSourceType } from '../research/types.js';

/** The source id every item of this provider is stored with. */
export const AGENT_REACH_SOURCE = 'agent_reach';

/**
 * The source id of an item that was read over a public route.
 *
 * A public route needs no login, so an item with this id was never behind an
 * account. Keeping the two apart makes the evidence trail honest: a reviewer
 * can see which items came from a session and which did not.
 */
export const AGENT_REACH_PUBLIC_SOURCE = 'agent_reach_public';

export interface AgentReachErrorPayload {
  /** NEED_LOGIN, RATE_LIMITED, TIMEOUT, PLATFORM_BLOCKED, ... */
  code: string;
  message: string;
  hint?: string;
  retry_after_seconds?: number;
}

export interface AgentReachEnvelope {
  schema_version?: number;
  ok: boolean;
  channel: string | null;
  action: string | null;
  backend: string | null;
  items: unknown[];
  meta?: Record<string, unknown> | null;
  error: AgentReachErrorPayload | null;
}

/** What the backend asks the worker to run. */
export interface AgentReachRequest {
  channel: string;
  action: string;
  /**
   * The arguments of the command, already in the order the Agent Reach
   * command line expects: required arguments first, then the optional ones as
   * "--name value".
   */
  args: string[];
  /** How long the command may take. */
  timeoutSeconds?: number;
}

/** What the worker answered. */
export interface AgentReachHealth {
  ok: boolean;
  version: string | null;
  channels: string[];
  requests: number;
  lastError: string | null;
}

/** One channel the provider knows how to use. */
export interface AgentReachChannelStatus {
  id: string;
  channel: string;
  action: string;
  sourceType: ResearchSourceType;
  enabled: boolean;
  /** True when the full result needs the browser session of a person. */
  sessionRequired: boolean;
  /** True when the channel can also answer without a login. */
  publicRoute: boolean;
  note: string;
}
