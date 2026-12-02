import { asc, eq } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { newId } from '../../utils/ids.js';

/** A list field accepts an array, or a single string that becomes one item. */
export type ListInput = string[] | string | null | undefined;

export interface ProductInput {
  name: string;
  description?: string | null;
  targetCustomer?: string | null;
  useCases?: ListInput;
  problemsSolved?: ListInput;
  keyBenefits?: ListInput;
  differentiators?: ListInput;
  features?: ListInput;
  caseStudies?: ListInput;
  valueProposition?: string | null;
  preferredCta?: string | null;
  brandVoice?: string | null;
  emailTone?: string | null;
  isActive?: boolean;
}

const LIST_FIELDS = ['useCases', 'problemsSolved', 'keyBenefits', 'differentiators', 'features', 'caseStudies'] as const;

/**
 * Normalise a list field.
 *
 * The API accepts whatever the caller sends, so a single string is accepted
 * for a list field and becomes a one item list. Without this a string would
 * be stored as a JSON string and later spread into single characters when a
 * draft checks the product terms.
 */
function toList(value: ListInput): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean);
  const single = String(value).trim();
  return single ? [single] : [];
}

/** Coerce the list fields of a stored record back into real arrays. */
function normalizeProduct(record: typeof schema.productProfiles.$inferSelect): ProductRecord {
  const fixed = { ...record } as Record<string, unknown>;
  for (const key of LIST_FIELDS) {
    fixed[key] = toList(fixed[key] as ListInput);
  }
  return fixed as unknown as ProductRecord;
}

export type ProductRecord = typeof schema.productProfiles.$inferSelect;

/**
 * Product and value proposition configuration (Part 2, section 19).
 * The AI must understand what is being sold before it connects a buying
 * signal with an outreach angle, so this profile is a first class record.
 */
export function createProduct(input: ProductInput): ProductRecord {
  const id = newId('prd');
  const now = new Date().toISOString();
  db.insert(schema.productProfiles)
    .values({
      id,
      name: input.name,
      description: input.description ?? null,
      targetCustomer: input.targetCustomer ?? null,
      useCases: toList(input.useCases),
      problemsSolved: toList(input.problemsSolved),
      keyBenefits: toList(input.keyBenefits),
      differentiators: toList(input.differentiators),
      features: toList(input.features),
      caseStudies: toList(input.caseStudies),
      valueProposition: input.valueProposition ?? null,
      preferredCta: input.preferredCta ?? null,
      brandVoice: input.brandVoice ?? null,
      emailTone: input.emailTone ?? null,
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getProduct(id) as ProductRecord;
}

export function getProduct(id: string): ProductRecord | undefined {
  const record = db.select().from(schema.productProfiles).where(eq(schema.productProfiles.id, id)).get();
  return record ? normalizeProduct(record) : undefined;
}

export function listProducts(): ProductRecord[] {
  return db
    .select()
    .from(schema.productProfiles)
    .orderBy(asc(schema.productProfiles.createdAt))
    .all()
    .map(normalizeProduct);
}

export function getActiveProduct(): ProductRecord | undefined {
  const record = db
    .select()
    .from(schema.productProfiles)
    .where(eq(schema.productProfiles.isActive, true))
    .orderBy(asc(schema.productProfiles.createdAt))
    .get();
  return record ? normalizeProduct(record) : undefined;
}

export function updateProduct(id: string, input: Partial<ProductInput>): ProductRecord | undefined {
  const existing = getProduct(id);
  if (!existing) return undefined;
  const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    patch[key] = (LIST_FIELDS as readonly string[]).includes(key) ? toList(value as ListInput) : value;
  }
  db.update(schema.productProfiles).set(patch as never).where(eq(schema.productProfiles.id, id)).run();
  return getProduct(id);
}

export function deleteProduct(id: string): boolean {
  const res = db.delete(schema.productProfiles).where(eq(schema.productProfiles.id, id)).run();
  return res.changes > 0;
}
