import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { WebsiteResearchProvider } from './website.js';
import { TavilyResearchProvider } from './tavily.js';
import { ExaResearchProvider } from './exa.js';
import { FirecrawlResearchProvider } from './firecrawl.js';
import { AgentReachResearchProvider } from '../agent-reach/provider.js';
import type { ResearchProvider } from './types.js';

export * from './types.js';
export * from './website.js';
export * from './tavily.js';
export * from './exa.js';
export * from './firecrawl.js';

const log = logger.child('research');

/**
 * All research providers. The company website provider is always first because
 * it needs no key, no quota and gives first-party evidence.
 */
export function researchProviders(): ResearchProvider[] {
  const providers: ResearchProvider[] = [new WebsiteResearchProvider()];
  if (env.TAVILY_API_KEY) providers.push(new TavilyResearchProvider());
  if (env.EXA_API_KEY) providers.push(new ExaResearchProvider());
  if (env.FIRECRAWL_API_KEY) providers.push(new FirecrawlResearchProvider());
  // Agent Reach is always in the list and decides for itself: it is off until
  // the operator turns it on, because it uses a browser session of a person.
  providers.push(new AgentReachResearchProvider());
  return providers;
}

export function researchProviderStatus(): { name: string; configured: boolean; requiresKey: string | null; note: string }[] {
  return researchProviders().map((provider) => ({
    name: provider.name,
    configured: provider.configured,
    requiresKey: provider.requiresKey,
    note: provider.note,
  }));
}
