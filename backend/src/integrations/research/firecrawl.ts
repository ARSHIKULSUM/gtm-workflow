import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import type { ResearchOptions, ResearchProvider, ResearchSourceItem, ResearchTarget } from './types.js';

const log = logger.child('research-firecrawl');

interface FirecrawlResult {
  url?: string;
  title?: string;
  description?: string;
  markdown?: string;
  metadata?: { title?: string; description?: string; sourceURL?: string; publishDate?: string };
}

/** Firecrawl search and extraction (free credits). Skipped when no key is set. */
export class FirecrawlResearchProvider implements ResearchProvider {
  readonly name = 'firecrawl';
  readonly configured = Boolean(env.FIRECRAWL_API_KEY);
  readonly requiresKey = 'FIRECRAWL_API_KEY';
  readonly note = 'Firecrawl search and page extraction - free credits';

  async collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]> {
    if (!this.configured) return [];
    const query = target.companyName + (target.industry ? ' ' + target.industry : '');
    try {
      const res = await httpRequest({
        provider: 'firecrawl',
        operation: 'search',
        url: env.FIRECRAWL_API_BASE_URL.replace(/\/+$/, '') + '/search',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (env.FIRECRAWL_API_KEY ?? '') },
        body: { query, limit: Math.max(3, Math.min(8, options.maxItems)) },
        timeoutMs: env.HTTP_TIMEOUT_MS,
        retries: 1,
        cacheTtlMs: 24 * 60 * 60 * 1000,
        respectRobots: false,
      });
      if (!res.ok) {
        log.warn('firecrawl search failed', { status: res.status });
        return [];
      }
      const payload = JSON.parse(res.body) as { data?: FirecrawlResult[] };
      const items: ResearchSourceItem[] = [];
      for (const result of payload.data ?? []) {
        if (!result.url) continue;
        items.push({
          provider: this.name,
          sourceType: 'web',
          title: result.title ?? result.metadata?.title ?? null,
          url: result.url,
          publishedAt: result.metadata?.publishDate ?? null,
          snippet: (result.description ?? result.markdown ?? '').slice(0, 600) || null,
          relevance: 0.5,
          isPersonLevel: false,
        });
      }
      return items.slice(0, options.maxItems);
    } catch (err) {
      log.warn('firecrawl search error', { err: String(err) });
      return [];
    }
  }
}
