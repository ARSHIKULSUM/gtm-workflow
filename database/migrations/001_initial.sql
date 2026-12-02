-- OpenGTM initial schema (Part 1)
-- Tables: ICP profiles, companies, contacts, technologies, field-level evidence,
-- email/phone records, qualification scores, workflow jobs, provider usage,
-- audit logs, suppression list, merge history, HTTP cache and app settings.

CREATE TABLE IF NOT EXISTS icp_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  industry TEXT,
  sub_industry TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  employee_min INTEGER,
  employee_max INTEGER,
  revenue_min REAL,
  revenue_max REAL,
  company_stage TEXT,
  funding_stage TEXT,
  business_model TEXT,
  technologies TEXT NOT NULL DEFAULT '[]',
  keywords TEXT NOT NULL DEFAULT '[]',
  excluded_industries TEXT NOT NULL DEFAULT '[]',
  excluded_company_types TEXT NOT NULL DEFAULT '[]',
  target_job_titles TEXT NOT NULL DEFAULT '[]',
  seniority_levels TEXT NOT NULL DEFAULT '[]',
  departments TEXT NOT NULL DEFAULT '[]',
  decision_maker_types TEXT NOT NULL DEFAULT '[]',
  contact_location TEXT,
  excluded_job_titles TEXT NOT NULL DEFAULT '[]',
  buying_signals TEXT NOT NULL DEFAULT '[]',
  weights TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_icp_active ON icp_profiles (is_active);

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  website TEXT,
  domain TEXT,
  normalized_domain TEXT,
  normalized_name TEXT,
  industry TEXT,
  sub_industry TEXT,
  description TEXT,
  products TEXT,
  target_customers TEXT,
  headquarters TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  employee_count INTEGER,
  revenue_estimate REAL,
  funding_stage TEXT,
  technologies TEXT NOT NULL DEFAULT '[]',
  linkedin_url TEXT,
  careers_url TEXT,
  company_status TEXT,
  discovery_source TEXT,
  discovery_source_url TEXT,
  first_discovered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  enrichment_status TEXT NOT NULL DEFAULT 'discovered',
  confidence INTEGER NOT NULL DEFAULT 0,
  size_bucket TEXT,
  merged_into_id TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_companies_domain ON companies (normalized_domain);
CREATE INDEX IF NOT EXISTS idx_companies_country ON companies (country);
CREATE INDEX IF NOT EXISTS idx_companies_industry ON companies (industry);
CREATE INDEX IF NOT EXISTS idx_companies_status ON companies (enrichment_status);
CREATE INDEX IF NOT EXISTS idx_companies_merged ON companies (merged_into_id);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id),
  first_name TEXT,
  last_name TEXT,
  full_name TEXT NOT NULL,
  normalized_full_name TEXT,
  job_title TEXT,
  department TEXT,
  seniority TEXT,
  current_company TEXT,
  email TEXT,
  email_verification_status TEXT,
  email_confidence INTEGER,
  phone TEXT,
  phone_source TEXT,
  profile_url TEXT,
  location TEXT,
  employment_status TEXT,
  discovery_source TEXT,
  discovery_source_url TEXT,
  discovered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  enrichment_status TEXT NOT NULL DEFAULT 'discovered',
  confidence INTEGER NOT NULL DEFAULT 0,
  merged_into_id TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts (company_id);
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts (email);
CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts (normalized_full_name);
CREATE INDEX IF NOT EXISTS idx_contacts_profile ON contacts (profile_url);
CREATE INDEX IF NOT EXISTS idx_contacts_merged ON contacts (merged_into_id);

CREATE TABLE IF NOT EXISTS company_technologies (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT,
  version TEXT,
  source TEXT NOT NULL,
  source_url TEXT,
  detected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confidence INTEGER NOT NULL DEFAULT 50,
  evidence TEXT,
  is_current INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_tech_company ON company_technologies (company_id);
CREATE INDEX IF NOT EXISTS idx_tech_name ON company_technologies (name);

CREATE TABLE IF NOT EXISTS enrichment_records (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  field TEXT NOT NULL,
  value TEXT,
  source TEXT NOT NULL,
  source_url TEXT,
  method TEXT NOT NULL DEFAULT 'observed',
  retrieved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  confidence INTEGER NOT NULL DEFAULT 50,
  last_verified_at TEXT,
  is_current INTEGER NOT NULL DEFAULT 1,
  conflicting_with TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_enr_entity ON enrichment_records (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_enr_field ON enrichment_records (field);
CREATE INDEX IF NOT EXISTS idx_enr_current ON enrichment_records (entity_type, entity_id, field, is_current);

CREATE TABLE IF NOT EXISTS email_records (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown',
  discovery_method TEXT,
  discovery_source TEXT,
  discovery_source_url TEXT,
  syntax_status TEXT,
  domain_status TEXT,
  mx_status TEXT,
  mailbox_verification_status TEXT,
  disposable_status TEXT,
  role_based_status TEXT,
  verification_provider TEXT,
  verification_date TEXT,
  confidence INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  is_current INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_email_contact ON email_records (contact_id);
CREATE INDEX IF NOT EXISTS idx_email_address ON email_records (email);
CREATE INDEX IF NOT EXISTS idx_email_status ON email_records (status);

CREATE TABLE IF NOT EXISTS phone_records (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  country_code TEXT,
  phone_type TEXT NOT NULL DEFAULT 'unknown',
  source_url TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  last_checked_at TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  contact_name TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_phone_contact ON phone_records (contact_id);
CREATE INDEX IF NOT EXISTS idx_phone_company ON phone_records (company_id);

CREATE TABLE IF NOT EXISTS qualification_scores (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  icp_profile_id TEXT REFERENCES icp_profiles(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0,
  deterministic_score INTEGER NOT NULL DEFAULT 0,
  ai_score INTEGER,
  category TEXT NOT NULL DEFAULT 'not_qualified',
  reasoning TEXT,
  evidence TEXT NOT NULL DEFAULT '[]',
  missing_fields TEXT NOT NULL DEFAULT '[]',
  confidence INTEGER NOT NULL DEFAULT 0,
  ai_model TEXT,
  ai_status TEXT,
  excluded_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_current INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_qual_contact ON qualification_scores (contact_id);
CREATE INDEX IF NOT EXISTS idx_qual_category ON qualification_scores (category);
CREATE INDEX IF NOT EXISTS idx_qual_icp ON qualification_scores (icp_profile_id);

CREATE TABLE IF NOT EXISTS workflow_jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  priority INTEGER NOT NULL DEFAULT 5,
  payload TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  progress TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  scheduled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  icp_profile_id TEXT,
  entity_type TEXT,
  entity_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON workflow_jobs (status);
CREATE INDEX IF NOT EXISTS idx_jobs_type ON workflow_jobs (type);

CREATE TABLE IF NOT EXISTS provider_usage (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  operation TEXT NOT NULL,
  success INTEGER NOT NULL DEFAULT 1,
  status_code INTEGER,
  latency_ms INTEGER,
  cached INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_usage_provider ON provider_usage (provider, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  actor TEXT NOT NULL DEFAULT 'system',
  before TEXT,
  after TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS suppression_list (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  contact_id TEXT,
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_suppression_email ON suppression_list (email);

CREATE TABLE IF NOT EXISTS merge_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  kept_id TEXT NOT NULL,
  merged_id TEXT NOT NULL,
  strategy TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_merge_entity ON merge_log (entity_type);

CREATE TABLE IF NOT EXISTS http_cache (
  id TEXT PRIMARY KEY,
  cache_key TEXT NOT NULL,
  url TEXT NOT NULL,
  status INTEGER,
  content_type TEXT,
  body TEXT,
  fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cache_key ON http_cache (cache_key);
CREATE INDEX IF NOT EXISTS idx_cache_expiry ON http_cache (expires_at);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
