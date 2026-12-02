import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import type { ResearchOptions, ResearchProvider, ResearchSourceItem, ResearchTarget } from './types.js';

const log = logger.child('research-exa');

interface ExaResult {
  title?: string;
  url?: string;
  publishedDate?: string;
  text?: string;
  score?: number;
}

/** Exa search (free tier). Skipped when no key is configured. */
export class ExaResearchProvider implements ResearchProvider {
  readonly name = 'exa';
  readonly configured = Boolean(env.EXA_API_KEY);
  readonly requiresKey = 'EXA_API_KEY';
  readonly note = 'Exa semantic web search - free tier';

  async collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]> {
    if (!this.configured) return [];
    const queries = [target.companyName + ' ' + (target.industry ?? '')].filter(Boolean);
    if (options.includePerson && target.contactName) {
      queries.push(target.contactName + ' ' + (target.contactTitle ?? '') + ' ' + target.companyName);
    }

    const items: ResearchSourceItem[] = [];
    const seen = new Set<string>();
    for (const query of queries) {
      if (items.length >= options.maxItems) break;
      try {
        const res = await httpRequest({
          provider: 'exa',
          operation: 'search',
          url: env.EXA_API_BASE_URL.replace(/\/+$/, '') + '/search',
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': env.EXA_API_KEY ?? '' },
          body: {
            query,
            numResults: Math.max(3, Math.min(8, options.maxItems)),
            contents: { text: { maxCharacters: 1200 } },
          },
          timeoutMs: env.HTTP_TIMEOUT_MS,
          retries: 1,
          cacheTtlMs: 24 * 60 * 60 * 1000,
          respectRobots: false,
        });
        if (!res.ok) {
          log.warn('exa search failed', { status: res.status });
          continue;
        }
        const payload = JSON.parse(res.body) as { results?: ExaResult[] };
        for (const result of payload.results ?? []) {
          if (!result.url || seen.has(result.url)) continue;
          seen.add(result.url);
          const isPerson = Boolean(target.contactName && result.title?.toLowerCase().includes(target.contactName.toLowerCase()));
          items.push({
            provider: this.name,
            sourceType: isPerson ? 'profile' : 'news',
            title: result.title ?? null,
            url: result.url,
            publishedAt: result.publishedDate ?? null,
            snippet: result.text ? result.text.slice(0, 600) : null,
            relevance: Math.max(0, Math.min(1, result.score ?? 0.5)),
            isPersonLevel: isPerson,
          });
        }
      } catch (err) {
        log.warn('exa search error', { err: String(err) });
      }
    }
    return items.slice(0, options.maxItems);
  }
}
