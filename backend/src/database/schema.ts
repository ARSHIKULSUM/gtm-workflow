import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { CriterionVerdict } from '../modules/icp/criteria.js';

const now = sql`CURRENT_TIMESTAMP`;

// ---------------------------------------------------------------- ICP
export const icpProfiles = sqliteTable(
  'icp_profiles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    industry: text('industry'),
    subIndustry: text('sub_industry'),
    country: text('country'),
    state: text('state'),
    city: text('city'),
    employeeMin: integer('employee_min'),
    employeeMax: integer('employee_max'),
    revenueMin: real('revenue_min'),
    revenueMax: real('revenue_max'),
    companyStage: text('company_stage'),
    fundingStage: text('funding_stage'),
    // How a company is matched: every criterion has to pass, or no criterion
    // may fail and the score has to reach the threshold.
    matchMode: text('match_mode').notNull().default('scored'),
    matchThreshold: integer('match_threshold').notNull().default(70),
    // Whether a profile that asks for a funding stage also accepts a later
    // one.
    fundingStageMode: text('funding_stage_mode').notNull().default('or_later'),
    businessModel: text('business_model'),
    technologies: text('technologies', { mode: 'json' }).$type<string[]>().notNull().default([]),
    keywords: text('keywords', { mode: 'json' }).$type<string[]>().notNull().default([]),
    excludedIndustries: text('excluded_industries', { mode: 'json' }).$type<string[]>().notNull().default([]),
    excludedCompanyTypes: text('excluded_company_types', { mode: 'json' }).$type<string[]>().notNull().default([]),
    targetJobTitles: text('target_job_titles', { mode: 'json' }).$type<string[]>().notNull().default([]),
    seniorityLevels: text('seniority_levels', { mode: 'json' }).$type<string[]>().notNull().default([]),
    departments: text('departments', { mode: 'json' }).$type<string[]>().notNull().default([]),
    decisionMakerTypes: text('decision_maker_types', { mode: 'json' }).$type<string[]>().notNull().default([]),
    contactLocation: text('contact_location'),
    excludedJobTitles: text('excluded_job_titles', { mode: 'json' }).$type<string[]>().notNull().default([]),
    buyingSignals: text('buying_signals', { mode: 'json' }).$type<string[]>().notNull().default([]),
    weights: text('weights', { mode: 'json' }).$type<Record<string, number>>().notNull().default({}),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [index('idx_icp_active').on(t.isActive)],
);

// ----------------------------------------------------------- Companies
export const companies = sqliteTable(
  'companies',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    website: text('website'),
    domain: text('domain'),
    normalizedDomain: text('normalized_domain'),
    normalizedName: text('normalized_name'),
    industry: text('industry'),
    subIndustry: text('sub_industry'),
    description: text('description'),
    products: text('products'),
    targetCustomers: text('target_customers'),
    headquarters: text('headquarters'),
    country: text('country'),
    state: text('state'),
    city: text('city'),
    employeeCount: integer('employee_count'),
    revenueEstimate: real('revenue_estimate'),
    fundingStage: text('funding_stage'),
    technologies: text('technologies', { mode: 'json' }).$type<string[]>().notNull().default([]),
    linkedinUrl: text('linkedin_url'),
    careersUrl: text('careers_url'),
    careersCheckedAt: text('careers_checked_at'),
    careersCheckStatus: text('careers_check_status'),
    // When the roles on the careers page of the company were read, what the
    // page said, and how many revenue roles it named.
    careersRolesAt: text('careers_roles_at'),
    careersRolesStatus: text('careers_roles_status'),
    careersRolesCount: integer('careers_roles_count'),
    apolloOrganizationId: text('apollo_organization_id'),
    apolloCheckedAt: text('apollo_checked_at'),
    companyStatus: text('company_status'),
    discoverySource: text('discovery_source'),
    discoverySourceUrl: text('discovery_source_url'),
    firstDiscoveredAt: text('first_discovered_at').notNull().default(now),
    lastUpdatedAt: text('last_updated_at').notNull().default(now),
    enrichmentStatus: text('enrichment_status').notNull().default('discovered'),
    confidence: integer('confidence').notNull().default(0),
    sizeBucket: text('size_bucket'),
    mergedIntoId: text('merged_into_id'),
    notes: text('notes'),
  },
  (t) => [
    index('idx_companies_domain').on(t.normalizedDomain),
    index('idx_companies_country').on(t.country),
    index('idx_companies_industry').on(t.industry),
    index('idx_companies_status').on(t.enrichmentStatus),
    index('idx_companies_merged').on(t.mergedIntoId),
  ],
);

// ------------------------------------------------------------- Contacts
export const contacts = sqliteTable(
  'contacts',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').references(() => companies.id),
    firstName: text('first_name'),
    lastName: text('last_name'),
    fullName: text('full_name').notNull(),
    normalizedFullName: text('normalized_full_name'),
    jobTitle: text('job_title'),
    department: text('department'),
    seniority: text('seniority'),
    currentCompany: text('current_company'),
    email: text('email'),
    emailVerificationStatus: text('email_verification_status'),
    emailConfidence: integer('email_confidence'),
    phone: text('phone'),
    phoneSource: text('phone_source'),
    profileUrl: text('profile_url'),
    location: text('location'),
    employmentStatus: text('employment_status'),
    discoverySource: text('discovery_source'),
    discoverySourceUrl: text('discovery_source_url'),
    discoveredAt: text('discovered_at').notNull().default(now),
    lastUpdatedAt: text('last_updated_at').notNull().default(now),
    enrichmentStatus: text('enrichment_status').notNull().default('discovered'),
    confidence: integer('confidence').notNull().default(0),
    mergedIntoId: text('merged_into_id'),
    notes: text('notes'),
  },
  (t) => [
    index('idx_contacts_company').on(t.companyId),
    index('idx_contacts_email').on(t.email),
    index('idx_contacts_name').on(t.normalizedFullName),
    index('idx_contacts_profile').on(t.profileUrl),
    index('idx_contacts_merged').on(t.mergedIntoId),
  ],
);

// ------------------------------------------------------- Company tech
export const companyTechnologies = sqliteTable(
  'company_technologies',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category'),
    version: text('version'),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    detectedAt: text('detected_at').notNull().default(now),
    confidence: integer('confidence').notNull().default(50),
    evidence: text('evidence'),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    index('idx_tech_company').on(t.companyId),
    index('idx_tech_name').on(t.name),
  ],
);

// ------------------------------- Field-level evidence (source tracking)
export const enrichmentRecords = sqliteTable(
  'enrichment_records',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    field: text('field').notNull(),
    value: text('value'),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    method: text('method').notNull().default('observed'),
    retrievedAt: text('retrieved_at').notNull().default(now),
    verificationStatus: text('verification_status').notNull().default('unverified'),
    confidence: integer('confidence').notNull().default(50),
    lastVerifiedAt: text('last_verified_at'),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
    conflictingWith: text('conflicting_with'),
    notes: text('notes'),
  },
  (t) => [
    index('idx_enr_entity').on(t.entityType, t.entityId),
    index('idx_enr_field').on(t.field),
    index('idx_enr_current').on(t.entityType, t.entityId, t.field, t.isCurrent),
  ],
);

// ---------------------------------------------------------- Email records
export const emailRecords = sqliteTable(
  'email_records',
  {
    id: text('id').primaryKey(),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    status: text('status').notNull().default('unknown'),
    discoveryMethod: text('discovery_method'),
    discoverySource: text('discovery_source'),
    discoverySourceUrl: text('discovery_source_url'),
    syntaxStatus: text('syntax_status'),
    domainStatus: text('domain_status'),
    mxStatus: text('mx_status'),
    mailboxVerificationStatus: text('mailbox_verification_status'),
    disposableStatus: text('disposable_status'),
    roleBasedStatus: text('role_based_status'),
    verificationProvider: text('verification_provider'),
    verificationDate: text('verification_date'),
    confidence: integer('confidence').notNull().default(0),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    index('idx_email_contact').on(t.contactId),
    index('idx_email_address').on(t.email),
    index('idx_email_status').on(t.status),
  ],
);

// ---------------------------------------------------------- Phone records
export const phoneRecords = sqliteTable(
  'phone_records',
  {
    id: text('id').primaryKey(),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    phone: text('phone').notNull(),
    countryCode: text('country_code'),
    phoneType: text('phone_type').notNull().default('unknown'),
    sourceUrl: text('source_url'),
    verificationStatus: text('verification_status').notNull().default('unverified'),
    lastCheckedAt: text('last_checked_at'),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    contactName: text('contact_name'),
    notes: text('notes'),
  },
  (t) => [
    index('idx_phone_contact').on(t.contactId),
    index('idx_phone_company').on(t.companyId),
  ],
);

// ------------------------------------------------- Qualification scores
export const qualificationScores = sqliteTable(
  'qualification_scores',
  {
    id: text('id').primaryKey(),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    icpProfileId: text('icp_profile_id').references(() => icpProfiles.id, { onDelete: 'cascade' }),
    score: integer('score').notNull().default(0),
    deterministicScore: integer('deterministic_score').notNull().default(0),
    aiScore: integer('ai_score'),
    category: text('category').notNull().default('not_qualified'),
    reasoning: text('reasoning'),
    evidence: text('evidence', { mode: 'json' }).$type<string[]>().notNull().default([]),
    missingFields: text('missing_fields', { mode: 'json' }).$type<string[]>().notNull().default([]),
    confidence: integer('confidence').notNull().default(0),
    aiModel: text('ai_model'),
    aiStatus: text('ai_status'),
    excludedReason: text('excluded_reason'),
    createdAt: text('created_at').notNull().default(now),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    index('idx_qual_contact').on(t.contactId),
    index('idx_qual_category').on(t.category),
    index('idx_qual_icp').on(t.icpProfileId),
  ],
);

// ------------------------------------------- The judgement of a company
export const companyIcpEvaluations = sqliteTable(
  'company_icp_evaluations',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    icpProfileId: text('icp_profile_id').notNull().references(() => icpProfiles.id, { onDelete: 'cascade' }),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    verdict: text('verdict').notNull(),
    score: integer('score').notNull().default(0),
    criteria: text('criteria', { mode: 'json' }).$type<CriterionVerdict[]>().notNull().default([]),
    passed: integer('passed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    unknownCount: integer('unknown_count').notNull().default(0),
    judged: integer('judged').notNull().default(0),
    excludedReason: text('excluded_reason'),
    evaluatedAt: text('evaluated_at').notNull(),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    index('idx_eval_company').on(t.companyId),
    index('idx_eval_icp').on(t.icpProfileId),
    index('idx_eval_icp_company').on(t.icpProfileId, t.companyId),
  ],
);

// ---------------------------------------------------------- Workflow jobs
export const workflowJobs = sqliteTable(
  'workflow_jobs',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    status: text('status').notNull().default('pending'),
    priority: integer('priority').notNull().default(5),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    progress: text('progress', { mode: 'json' }).$type<Record<string, unknown>>(),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    scheduledAt: text('scheduled_at').notNull().default(now),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull().default(now),
    icpProfileId: text('icp_profile_id'),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
  },
  (t) => [
    index('idx_jobs_status').on(t.status),
    index('idx_jobs_type').on(t.type),
  ],
);

// -------------------------------------------------------- Provider usage
export const providerUsage = sqliteTable(
  'provider_usage',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    operation: text('operation').notNull(),
    success: integer('success', { mode: 'boolean' }).notNull().default(true),
    statusCode: integer('status_code'),
    latencyMs: integer('latency_ms'),
    cached: integer('cached', { mode: 'boolean' }).notNull().default(false),
    creditsUsed: integer('credits_used'),
    note: text('note'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('idx_usage_provider').on(t.provider, t.createdAt)],
);

// ------------------------------------------------- Apify run ledger + budget
export const apifyRuns = sqliteTable(
  'apify_runs',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    actorId: text('actor_id').notNull(),
    purpose: text('purpose').notNull(),
    status: text('status').notNull().default('reserved'),
    unit: text('unit').notNull(),
    estimatedUnits: integer('estimated_units').notNull().default(0),
    actualUnits: integer('actual_units'),
    estimatedCostUsd: real('estimated_cost_usd').notNull().default(0),
    actualCostUsd: real('actual_cost_usd'),
    maxTotalChargeUsd: real('max_total_charge_usd'),
    priceBasis: text('price_basis'),
    input: text('input', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    resultSummary: text('result_summary', { mode: 'json' }).$type<Record<string, unknown>>(),
    apifyRunId: text('apify_run_id'),
    datasetId: text('dataset_id'),
    icpId: text('icp_id'),
    companyId: text('company_id'),
    error: text('error'),
    createdAt: text('created_at').notNull().default(now),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
  },
  (t) => [
    index('idx_apify_runs_status').on(t.status),
    index('idx_apify_runs_provider').on(t.provider, t.createdAt),
  ],
);

// ------------------------------------------------------------ Audit logs
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    actor: text('actor').notNull().default('system'),
    before: text('before', { mode: 'json' }).$type<Record<string, unknown>>(),
    after: text('after', { mode: 'json' }).$type<Record<string, unknown>>(),
    note: text('note'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('idx_audit_entity').on(t.entityType, t.entityId)],
);

// ------------------------------------------------------- Suppression list
export const suppressionList = sqliteTable(
  'suppression_list',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    contactId: text('contact_id'),
    reason: text('reason'),
    source: text('source').notNull().default('manual'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('idx_suppression_email').on(t.email)],
);

// ----------------------------------------------------------- Merge history
export const mergeLog = sqliteTable(
  'merge_log',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(),
    keptId: text('kept_id').notNull(),
    mergedId: text('merged_id').notNull(),
    strategy: text('strategy').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('idx_merge_entity').on(t.entityType)],
);

// ---------------------------------------------- Part 2: product profiles
export const productProfiles = sqliteTable(
  'product_profiles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    targetCustomer: text('target_customer'),
    useCases: text('use_cases', { mode: 'json' }).$type<string[]>().notNull().default([]),
    problemsSolved: text('problems_solved', { mode: 'json' }).$type<string[]>().notNull().default([]),
    keyBenefits: text('key_benefits', { mode: 'json' }).$type<string[]>().notNull().default([]),
    differentiators: text('differentiators', { mode: 'json' }).$type<string[]>().notNull().default([]),
    features: text('features', { mode: 'json' }).$type<string[]>().notNull().default([]),
    caseStudies: text('case_studies', { mode: 'json' }).$type<string[]>().notNull().default([]),
    valueProposition: text('value_proposition'),
    preferredCta: text('preferred_cta'),
    brandVoice: text('brand_voice'),
    emailTone: text('email_tone'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [index('idx_products_active').on(t.isActive)],
);

// --------------------------------------------- Part 2: research and signals
export const researchReports = sqliteTable(
  'research_reports',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    icpProfileId: text('icp_profile_id').references(() => icpProfiles.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('completed'),
    companySummary: text('company_summary'),
    personSummary: text('person_summary'),
    outreachAngle: text('outreach_angle'),
    missingInformation: text('missing_information', { mode: 'json' }).$type<string[]>().notNull().default([]),
    sourcesCount: integer('sources_count').notNull().default(0),
    signalsCount: integer('signals_count').notNull().default(0),
    aiStatus: text('ai_status'),
    aiModel: text('ai_model'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    providers: text('providers', { mode: 'json' }).$type<string[]>().notNull().default([]),
    error: text('error'),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [
    index('idx_research_contact').on(t.contactId),
    index('idx_research_company').on(t.companyId),
    index('idx_research_created').on(t.createdAt),
  ],
);

export const researchSources = sqliteTable(
  'research_sources',
  {
    id: text('id').primaryKey(),
    reportId: text('report_id').notNull().references(() => researchReports.id, { onDelete: 'cascade' }),
    companyId: text('company_id'),
    contactId: text('contact_id'),
    provider: text('provider').notNull(),
    sourceType: text('source_type').notNull(),
    title: text('title'),
    url: text('url').notNull(),
    publishedAt: text('published_at'),
    snippet: text('snippet'),
    relevance: real('relevance').notNull().default(0),
    isPersonLevel: integer('is_person_level', { mode: 'boolean' }).notNull().default(false),
    retrievedAt: text('retrieved_at').notNull().default(now),
  },
  (t) => [
    index('idx_research_sources_report').on(t.reportId),
    index('idx_research_sources_url').on(t.url),
  ],
);

export const buyingSignals = sqliteTable(
  'buying_signals',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    contactId: text('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
    reportId: text('report_id').references(() => researchReports.id, { onDelete: 'cascade' }),
    signalType: text('signal_type').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    evidence: text('evidence'),
    sourceUrl: text('source_url'),
    sourceTitle: text('source_title'),
    publishedAt: text('published_at'),
    discoveredAt: text('discovered_at').notNull().default(now),
    interpretation: text('interpretation'),
    relevanceScore: integer('relevance_score').notNull().default(0),
    recencyScore: integer('recency_score').notNull().default(0),
    evidenceQuality: integer('evidence_quality').notNull().default(0),
    confidence: integer('confidence').notNull().default(0),
    priorityScore: integer('priority_score').notNull().default(0),
    status: text('status').notNull().default('new'),
    aiStatus: text('ai_status'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [
    index('idx_signals_company').on(t.companyId),
    index('idx_signals_contact').on(t.contactId),
    index('idx_signals_type').on(t.signalType),
    index('idx_signals_priority').on(t.priorityScore),
  ],
);

export const emailDrafts = sqliteTable(
  'email_drafts',
  {
    id: text('id').primaryKey(),
    contactId: text('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
    companyId: text('company_id'),
    icpProfileId: text('icp_profile_id'),
    reportId: text('report_id').references(() => researchReports.id, { onDelete: 'set null' }),
    signalId: text('signal_id').references(() => buyingSignals.id, { onDelete: 'set null' }),
    productProfileId: text('product_profile_id').references(() => productProfiles.id, { onDelete: 'set null' }),
    subject: text('subject'),
    body: text('body'),
    personalizationAngle: text('personalization_angle'),
    supportingEvidence: text('supporting_evidence', { mode: 'json' }).$type<string[]>().notNull().default([]),
    sourceUrls: text('source_urls', { mode: 'json' }).$type<string[]>().notNull().default([]),
    qualityScore: integer('quality_score').notNull().default(0),
    qualityChecks: text('quality_checks', { mode: 'json' }).$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('draft'),
    generator: text('generator').notNull().default('deterministic'),
    aiStatus: text('ai_status'),
    model: text('model'),
    reviewRequired: integer('review_required', { mode: 'boolean' }).notNull().default(true),
    wordCount: integer('word_count').notNull().default(0),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [
    index('idx_drafts_contact').on(t.contactId),
    index('idx_drafts_status').on(t.status),
    index('idx_drafts_created').on(t.createdAt),
  ],
);

// ------------------------------------------------------------- HTTP cache
export const httpCache = sqliteTable(
  'http_cache',
  {
    id: text('id').primaryKey(),
    cacheKey: text('cache_key').notNull(),
    url: text('url').notNull(),
    status: integer('status'),
    contentType: text('content_type'),
    body: text('body'),
    fetchedAt: text('fetched_at').notNull().default(now),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [uniqueIndex('idx_cache_key').on(t.cacheKey), index('idx_cache_expiry').on(t.expiresAt)],
);

// ---------------------------------------------------------- App settings
export const appSettings = sqliteTable(
  'app_settings',
  {
    key: text('key').primaryKey(),
    value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
    updatedAt: text('updated_at').notNull().default(now),
  },
);
