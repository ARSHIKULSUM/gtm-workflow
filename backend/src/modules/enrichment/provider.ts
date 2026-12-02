import type { schema } from '../../database/client.js';
import type { EvidenceMethod } from '../verification/confidence.js';

export type CompanyRecord = typeof schema.companies.$inferSelect;
export type ContactRecord = typeof schema.contacts.$inferSelect;

/** A single field claim produced by a provider. */
export interface EnrichmentCandidate {
  field: string;
  value: string | number | null;
  source: string;
  sourceUrl?: string | null;
  method?: EvidenceMethod;
  notes?: string;
}

export interface ProviderStatusInfo {
  name: string;
  configured: boolean;
  requiresKey: string | null;
  note: string;
}

export interface ProviderUsageInfo {
  name: string;
  calls: number;
  failures: number;
  lastUsedAt: string | null;
}

/**
 * Common interface implemented by every enrichment provider.
 * The waterfall engine walks providers in priority order and stops as soon as a
 * field has sufficient evidence.
 */
export interface EnrichmentProvider {
  readonly name: string;
  readonly priority: number;
  enrichCompany(company: CompanyRecord): Promise<EnrichmentCandidate[]>;
  enrichContact(contact: ContactRecord): Promise<EnrichmentCandidate[]>;
  getAvailableFields(entityType: 'company' | 'contact'): string[];
  getProviderStatus(): ProviderStatusInfo;
  getUsageInformation(): ProviderUsageInfo;
}
