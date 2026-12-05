import { asc, eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { env } from '../../config/env.js';
import type { IcpSearchCriteria } from '../../integrations/types.js';

/**
 * A list field accepts an array, or a comma separated string.
 *
 * The API accepts whatever the caller sends, so a list field can arrive as a
 * single string. Without normalising it the string is stored as a JSON
 * string: the dashboard then calls .join() on it and the page crashes, and
 * the qualification spreads it into single characters.
 */
export type ListInput = string[] | string | null | undefined;

const LIST_FIELDS = [
  'technologies',
  'keywords',
  'excludedIndustries',
  'excludedCompanyTypes',
  'targetJobTitles',
  'seniorityLevels',
  'departments',
  'decisionMakerTypes',
  'excludedJobTitles',
  'buyingSignals',
] as const;

/**
 * Normalise a list field into a real list.
 *
 * A string is split on the comma, because the only string form in practice is
 * the comma separated text the dashboard form sends.
 */
function toList(value: ListInput): string[] {
  if (value === null || value === undefined) return [];
  const items = Array.isArray(value) ? value : String(value).split(',');
  return items.map((item) => String(item ?? '').trim()).filter(Boolean);
}

/** Coerce the list fields of a stored record back into real arrays. */
function normalizeIcp(record: typeof schema.icpProfiles.$inferSelect): typeof schema.icpProfiles.$inferSelect {
  const fixed = { ...record } as Record<string, unknown>;
  for (const key of LIST_FIELDS) {
    fixed[key] = toList(fixed[key] as ListInput);
  }
  return fixed as unknown as typeof schema.icpProfiles.$inferSelect;
}

export interface IcpInput {
  name: string;
  description?: string | null;
  industry?: string | null;
  subIndustry?: string | null;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  employeeMin?: number | null;
  employeeMax?: number | null;
  revenueMin?: number | null;
  revenueMax?: number | null;
  companyStage?: string | null;
  fundingStage?: string | null;
  /**
   * How a company is matched: "strict" asks every criterion to pass,
   * "scored" asks that no criterion failed and that the score reaches the
   * threshold.
   */
  matchMode?: string | null;
  /** The score a company has to reach to be a match, when the mode is scored. */
  matchThreshold?: number | null;
  /**
   * Whether a profile that asks for a funding stage also accepts a later
   * one: "or_later" or "exact".
   */
  fundingStageMode?: string | null;
  businessModel?: string | null;
  technologies?: ListInput;
  keywords?: ListInput;
  excludedIndustries?: ListInput;
  excludedCompanyTypes?: ListInput;
  targetJobTitles?: ListInput;
  seniorityLevels?: ListInput;
  departments?: ListInput;
  decisionMakerTypes?: ListInput;
  contactLocation?: string | null;
  excludedJobTitles?: ListInput;
  buyingSignals?: ListInput;
  weights?: Record<string, number>;
  /** Only one profile should be active at a time. */
  isActive?: boolean;
}

export function defaultWeights(): Record<string, number> {
  return {
    industry: env.QUAL_WEIGHT_INDUSTRY,
    companySize: env.QUAL_WEIGHT_SIZE,
    geography: env.QUAL_WEIGHT_GEOGRAPHY,
    revenue: env.QUAL_WEIGHT_REVENUE,
    technology: env.QUAL_WEIGHT_TECHNOLOGY,
    decisionMakerRole: env.QUAL_WEIGHT_ROLE,
    buyingSignal: env.QUAL_WEIGHT_BUYING_SIGNAL,
  };
}

export function createIcp(input: IcpInput): typeof schema.icpProfiles.$inferSelect {
  const id = newId('icp');
  const now = new Date().toISOString();
  db.insert(schema.icpProfiles)
    .values({
      id,
      name: input.name,
      description: input.description ?? null,
      industry: input.industry ?? null,
      subIndustry: input.subIndustry ?? null,
      country: input.country ?? null,
      state: input.state ?? null,
      city: input.city ?? null,
      employeeMin: input.employeeMin ?? null,
      employeeMax: input.employeeMax ?? null,
      revenueMin: input.revenueMin ?? null,
      revenueMax: input.revenueMax ?? null,
      companyStage: input.companyStage ?? null,
      fundingStage: input.fundingStage ?? null,
      matchMode: input.matchMode === 'strict' ? 'strict' : 'scored',
      matchThreshold: typeof input.matchThreshold === 'number' && input.matchThreshold > 0 ? Math.round(input.matchThreshold) : 70,
      fundingStageMode: input.fundingStageMode === 'exact' ? 'exact' : 'or_later',
      businessModel: input.businessModel ?? null,
      technologies: toList(input.technologies),
      keywords: toList(input.keywords),
      excludedIndustries: toList(input.excludedIndustries),
      excludedCompanyTypes: toList(input.excludedCompanyTypes),
      targetJobTitles: toList(input.targetJobTitles),
      seniorityLevels: toList(input.seniorityLevels),
      departments: toList(input.departments),
      decisionMakerTypes: toList(input.decisionMakerTypes),
      contactLocation: input.contactLocation ?? null,
      excludedJobTitles: toList(input.excludedJobTitles),
      buyingSignals: toList(input.buyingSignals),
      weights: { ...defaultWeights(), ...(input.weights ?? {}) },
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getIcp(id) as typeof schema.icpProfiles.$inferSelect;
}

export function getIcp(id: string): typeof schema.icpProfiles.$inferSelect | undefined {
  const record = db.select().from(schema.icpProfiles).where(eq(schema.icpProfiles.id, id)).get();
  return record ? normalizeIcp(record) : undefined;
}

export function listIcps(): typeof schema.icpProfiles.$inferSelect[] {
  return db
    .select()
    .from(schema.icpProfiles)
    .orderBy(asc(schema.icpProfiles.createdAt))
    .all()
    .map(normalizeIcp);
}

export function updateIcp(id: string, input: Partial<IcpInput>): typeof schema.icpProfiles.$inferSelect | undefined {
  const existing = getIcp(id);
  if (!existing) return undefined;
  const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  for (const [key, value] of Object.entries(input)) {
    if (key === 'weights') {
      patch.weights = { ...defaultWeights(), ...(existing.weights ?? {}), ...((value as Record<string, number>) ?? {}) };
      continue;
    }
    if (key === 'matchMode') {
      patch.matchMode = value === 'strict' ? 'strict' : 'scored';
      continue;
    }
    if (key === 'fundingStageMode') {
      patch.fundingStageMode = value === 'exact' ? 'exact' : 'or_later';
      continue;
    }
    if (value === undefined) continue;
    patch[key] = (LIST_FIELDS as readonly string[]).includes(key) ? toList(value as ListInput) : value;
  }
  db.update(schema.icpProfiles).set(patch as never).where(eq(schema.icpProfiles.id, id)).run();
  return getIcp(id);
}

export function deleteIcp(id: string): boolean {
  const res = db.delete(schema.icpProfiles).where(eq(schema.icpProfiles.id, id)).run();
  return res.changes > 0;
}

export function toSearchCriteria(icp: typeof schema.icpProfiles.$inferSelect): IcpSearchCriteria {
  return {
    industry: icp.industry,
    subIndustry: icp.subIndustry,
    country: icp.country,
    state: icp.state,
    city: icp.city,
    employeeMin: icp.employeeMin,
    employeeMax: icp.employeeMax,
    keywords: toList(icp.keywords),
    technologies: toList(icp.technologies),
    excludedIndustries: toList(icp.excludedIndustries),
    excludedCompanyTypes: toList(icp.excludedCompanyTypes),
  };
}
