import { asc, eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';
import { env } from '../../config/env.js';
import type { IcpSearchCriteria } from '../../integrations/types.js';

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
  businessModel?: string | null;
  technologies?: string[];
  keywords?: string[];
  excludedIndustries?: string[];
  excludedCompanyTypes?: string[];
  targetJobTitles?: string[];
  seniorityLevels?: string[];
  departments?: string[];
  decisionMakerTypes?: string[];
  contactLocation?: string | null;
  excludedJobTitles?: string[];
  buyingSignals?: string[];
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
      businessModel: input.businessModel ?? null,
      technologies: input.technologies ?? [],
      keywords: input.keywords ?? [],
      excludedIndustries: input.excludedIndustries ?? [],
      excludedCompanyTypes: input.excludedCompanyTypes ?? [],
      targetJobTitles: input.targetJobTitles ?? [],
      seniorityLevels: input.seniorityLevels ?? [],
      departments: input.departments ?? [],
      decisionMakerTypes: input.decisionMakerTypes ?? [],
      contactLocation: input.contactLocation ?? null,
      excludedJobTitles: input.excludedJobTitles ?? [],
      buyingSignals: input.buyingSignals ?? [],
      weights: { ...defaultWeights(), ...(input.weights ?? {}) },
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getIcp(id) as typeof schema.icpProfiles.$inferSelect;
}

export function getIcp(id: string): typeof schema.icpProfiles.$inferSelect | undefined {
  return db.select().from(schema.icpProfiles).where(eq(schema.icpProfiles.id, id)).get();
}

export function listIcps(): typeof schema.icpProfiles.$inferSelect[] {
  return db.select().from(schema.icpProfiles).orderBy(asc(schema.icpProfiles.createdAt)).all();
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
    if (value === undefined) continue;
    patch[key] = value;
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
    keywords: icp.keywords ?? [],
    technologies: icp.technologies ?? [],
    excludedIndustries: icp.excludedIndustries ?? [],
    excludedCompanyTypes: icp.excludedCompanyTypes ?? [],
  };
}
