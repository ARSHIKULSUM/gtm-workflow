export * from './types.js';
export * from './client.js';
export * from './provider.js';

import { env } from '../../config/env.js';
import { agentReachPlan, enabledAgentReachChannels } from './provider.js';
import { agentReachUrl, isAgentReachEnabled } from './client.js';
import type { AgentReachChannelStatus } from './types.js';

export interface AgentReachStatus {
  /** True when the provider is on and has a worker to talk to. */
  configured: boolean;
  /** The address of the worker, without its value. */
  url: 'absent' | 'empty' | 'present';
  /** The token of the worker, without its value. */
  token: 'absent' | 'empty' | 'present';
  channels: AgentReachChannelStatus[];
  /** The channels the operator turned on. */
  enabledChannels: string[];
  /** The channels this build does not know. */
  unknownChannels: string[];
  limits: {
    maxRequestsPerRun: number;
    itemsPerChannel: number;
    timeoutMs: number;
  };
  note: string;
}

/**
 * What the deployment knows about Agent Reach.
 *
 * The provider is off until the operator turns it on and gives it the address
 * of the worker, because the worker holds a browser session of a person.
 */
export function agentReachStatus(): AgentReachStatus {
  const requested = (env.AGENT_REACH_CHANNELS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const enabled = enabledAgentReachChannels();
  const channels: AgentReachChannelStatus[] = enabled.map((id) => {
    const plan = agentReachPlan(id);
    return {
      id,
      channel: plan?.channel ?? id,
      action: plan?.action ?? '',
      sourceType: plan?.sourceType ?? 'web',
      enabled: true,
      sessionRequired: plan?.sessionRequired ?? false,
      publicRoute: plan?.publicRoute ?? false,
      note: plan?.note ?? '',
    };
  });
  return {
    configured: isAgentReachEnabled(),
    url: agentReachUrl() ? 'present' : process.env.AGENT_REACH_URL === undefined ? 'absent' : 'empty',
    token:
      (env.AGENT_REACH_TOKEN ?? '').trim() === ''
        ? process.env.AGENT_REACH_TOKEN === undefined
          ? 'absent'
          : 'empty'
        : 'present',
    channels,
    enabledChannels: enabled,
    unknownChannels: requested.filter((id) => !enabled.includes(id)),
    limits: {
      maxRequestsPerRun: env.AGENT_REACH_MAX_REQUESTS_PER_RUN,
      itemsPerChannel: env.AGENT_REACH_ITEMS_PER_CHANNEL,
      timeoutMs: env.AGENT_REACH_TIMEOUT_MS,
    },
    note:
      'Agent Reach runs on a machine with a browser session, not inside a function. ' +
      'The worker bridges it, one command at a time, and every item is stored with the source id agent_reach.',
  };
}
