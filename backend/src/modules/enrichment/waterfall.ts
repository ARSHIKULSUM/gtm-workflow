import { logger } from '../../utils/logger.js';
import { listFieldEvidence, recordFieldEvidence } from '../verification/field-store.js';
import type { CompanyRecord, ContactRecord, EnrichmentCandidate, EnrichmentProvider } from './provider.js';

const log = logger.child('waterfall');

export interface WaterfallOptions {
  providers: EnrichmentProvider[];
  /** Confidence at which a field is considered good enough to stop looking. */
  sufficiencyThreshold?: number;
}

export interface WaterfallResult {
  enrichedFields: string[];
  missingFields: string[];
  conflicts: string[];
  providersUsed: string[];
  errors: string[];
  skipped: string[];
  /** An address published on a source page (never a predicted one). */
  publishedEmail?: EnrichmentCandidate;
}

function currentEvidenceMap(
  entityType: 'company' | 'contact',
  entityId: string,
): Map<string, { confidence: number; status: string; verifiedAt: string | null }> {
  const map = new Map<string, { confidence: number; status: string; verifiedAt: string | null }>();
  for (const row of listFieldEvidence(entityType, entityId)) {
    if (!row.isCurrent) continue;
    const existing = map.get(row.field);
    if (!existing || row.confidence > existing.confidence) {
      map.set(row.field, { confidence: row.confidence, status: row.verificationStatus, verifiedAt: row.lastVerifiedAt });
    }
  }
  return map;
}

/**
 * Waterfall enrichment.
 *
 * Each provider is consulted once for the entity and its claims are cached. For
 * every missing field the cached claims are then walked in provider priority
 * order: the first provider that supplies the field wins, the value is validated
 * and compared with what is already stored, and the walk stops as soon as the
 * field has sufficient evidence or no provider can supply it.
 */
export async function runWaterfall(
  entityType: 'company' | 'contact',
  entity: CompanyRecord | ContactRecord,
  options: WaterfallOptions,
): Promise<WaterfallResult> {
  const threshold = options.sufficiencyThreshold ?? 70;
  const providers = [...options.providers].sort((a, b) => a.priority - b.priority);
  const entityId = entity.id;

  const result: WaterfallResult = {
    enrichedFields: [],
    missingFields: [],
    conflicts: [],
    providersUsed: [],
    errors: [],
    skipped: [],
  };

  const rememberEmail = (candidate: EnrichmentCandidate): void => {
    if (candidate.field !== 'email') return;
    if (candidate.method === 'predicted') return;
    if (!result.publishedEmail) result.publishedEmail = candidate;
  };

  // Step 1: query every configured provider once.
  const claimsByProvider = new Map<string, EnrichmentCandidate[]>();
  for (const provider of providers) {
    if (!provider.getProviderStatus().configured) continue;
    try {
      const candidates = entityType === 'company'
        ? await provider.enrichCompany(entity as CompanyRecord)
        : await provider.enrichContact(entity as ContactRecord);
      claimsByProvider.set(provider.name, candidates);
      if (!result.providersUsed.includes(provider.name)) result.providersUsed.push(provider.name);
    } catch (err) {
      log.warn('enrichment provider failed', { provider: provider.name, err: String(err) });
      result.errors.push(provider.name + ': ' + String(err));
    }
  }

  // Step 2: walk the providers per field.
  const fields = new Set<string>();
  for (const provider of providers) {
    for (const field of provider.getAvailableFields(entityType)) fields.add(field);
  }

  const evidence = currentEvidenceMap(entityType, entityId);

  for (const field of fields) {
    const current = evidence.get(field);
    if (current && current.confidence >= threshold && current.status !== 'conflicting') {
      result.skipped.push(field);
      continue;
    }

    for (const provider of providers) {
      if (!provider.getAvailableFields(entityType).includes(field)) continue;
      const candidates = claimsByProvider.get(provider.name) ?? [];
      const forField = candidates.filter(
        (candidate) =>
          candidate.field === field &&
          candidate.value !== null &&
          candidate.value !== undefined &&
          String(candidate.value).trim() !== '',
      );
      if (!forField.length) continue;

      for (const candidate of forField) rememberEmail(candidate);
      const outcomes = recordFieldEvidence(entityType, entityId, forField);
      for (const outcome of outcomes) {
        if (outcome.conflict && !result.conflicts.includes(field)) result.conflicts.push(field);
        if (outcome.applied && !result.enrichedFields.includes(field)) result.enrichedFields.push(field);
      }

      const updated = currentEvidenceMap(entityType, entityId).get(field);
      if (updated && updated.confidence >= threshold) break;
    }
  }

  const finalEvidence = currentEvidenceMap(entityType, entityId);
  for (const field of fields) {
    if (!finalEvidence.has(field)) result.missingFields.push(field);
  }

  log.info('waterfall finished', { entityType, entityId, enriched: result.enrichedFields.length, missing: result.missingFields.length });
  return result;
}
