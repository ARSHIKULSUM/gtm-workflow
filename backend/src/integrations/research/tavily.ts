import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import type { ResearchOptions, ResearchProvider, ResearchSourceItem, ResearchTarget } from './types.js';

const log = logger.child('research-tavily');

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  published_date?: string;
}

/**
 * Tavily search (free tier). The provider is skipped when no key is set and
 * never blocks the research agent.
 */
export class TavilyResearchProvider implements ResearchProvider {
  readonly name = 'tavily';
  readonly configured = Boolean(env.TAVILY_API_KEY);
  readonly requiresKey = 'TAVILY_API_KEY';
  readonly note = 'Tavily web and news search - free tier';

  async collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]> {
    if (!this.configured) return [];
    const queries = [
      target.companyName + (target.domain ? ' company news' : ''),
      target.companyName + ' funding OR partnership OR expands',
    ];
    if (options.includePerson && target.contactName) {
      queries.push(target.contactName + ' ' + (target.contactTitle ?? '') + ' ' + target.companyName);
    }

    const items: ResearchSourceItem[] = [];
    const seen = new Set<string>();
    for (const query of queries) {
      if (items.length >= options.maxItems) break;
      try {
        const res = await httpRequest({
          provider: 'tavily',
          operation: 'search',
          url: env.TAVILY_API_BASE_URL.replace(/\/+$/, '') + '/search',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: {
            api_key: env.TAVILY_API_KEY,
            query,
            max_results: Math.max(3, Math.min(8, options.maxItems)),
            search_depth: 'basic',
            topic: 'general',
            include_raw_content: false,
          },
          timeoutMs: env.HTTP_TIMEOUT_MS,
          retries: 1,
          cacheTtlMs: 24 * 60 * 60 * 1000,
          respectRobots: false,
        });
        if (!res.ok) {
          log.warn('tavily search failed', { status: res.status });
          continue;
        }
        const payload = JSON.parse(res.body) as { results?: TavilyResult[] };
        for (const result of payload.results ?? []) {
          if (!result.url || seen.has(result.url)) continue;
          seen.add(result.url);
          const isPerson = Boolean(target.contactName && result.title?.toLowerCase().includes(target.contactName.toLowerCase()));
          items.push({
            provider: this.name,
            sourceType: isPerson ? 'profile' : 'news',
            title: result.title ?? null,
            url: result.url,
            publishedAt: result.published_date ?? null,
            snippet: result.content ? result.content.slice(0, 600) : null,
            relevance: Math.max(0, Math.min(1, result.score ?? 0.5)),
            isPersonLevel: isPerson,
          });
        }
      } catch (err) {
        log.warn('tavily search error', { err: String(err) });
      }
    }
    return items.slice(0, options.maxItems);
  }
}
