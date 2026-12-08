/**
 * Research provider abstraction (Part 2, section 16).
 *
 * Every source of public information implements the same interface, so the
 * research agent can switch between a free web search provider, a scraping
 * provider or the company's own website without changing the application.
 */

export type ResearchSourceType =
  | 'news'
  | 'blog'
  | 'careers'
  | 'job'
  | 'web'
  | 'profile'
  | 'encyclopedia'
  | 'rss';

export interface ResearchSourceItem {
  provider: string;
  sourceType: ResearchSourceType;
  title: string | null;
  url: string;
  publishedAt: string | null;
  snippet: string | null;
  /** 0-1, how relevant the item looks for the target. */
  relevance: number;
  /** True when the item describes the person rather than the company. */
  isPersonLevel: boolean;
  /** The title of the page this item was found on, when it was not the item itself. */
  pageTitle?: string | null;
}

export interface ResearchTarget {
  companyName: string;
  industry: string | null;
  domain: string | null;
  website: string | null;
  contactName: string | null;
  contactTitle: string | null;
  contactLocation: string | null;
  /** Where the company is, when the workspace knows it. */
  companyLocation?: string | null;
  /** The careers page, when the workspace has already read and stored it. */
  careersUrl?: string | null;
}

export interface ResearchOptions {
  /** Maximum number of items this provider may return. */
  maxItems: number;
  /** Maximum number of pages this provider may fetch. */
  maxPages: number;
  /** Whether person level research should be attempted. */
  includePerson: boolean;
}

export interface ResearchProvider {
  readonly name: string;
  readonly configured: boolean;
  readonly requiresKey: string | null;
  readonly note: string;
  collect(target: ResearchTarget, options: ResearchOptions): Promise<ResearchSourceItem[]>;
}

export interface JobPosting {
  title: string;
  location: string | null;
  department: string | null;
  description: string | null;
  postedAt: string | null;
  url: string;
}

export function emptyResearchOptions(overrides: Partial<ResearchOptions> = {}): ResearchOptions {
  return { maxItems: 20, maxPages: 6, includePerson: true, ...overrides };
}
