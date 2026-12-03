-- OpenGTM Part 2 schema: AI research, buying signals and personalised outreach.
-- Tables: product profiles, research reports, research sources, buying signals, email drafts.

CREATE TABLE IF NOT EXISTS product_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  target_customer TEXT,
  use_cases TEXT NOT NULL DEFAULT '[]',
  problems_solved TEXT NOT NULL DEFAULT '[]',
  key_benefits TEXT NOT NULL DEFAULT '[]',
  differentiators TEXT NOT NULL DEFAULT '[]',
  features TEXT NOT NULL DEFAULT '[]',
  case_studies TEXT NOT NULL DEFAULT '[]',
  value_proposition TEXT,
  preferred_cta TEXT,
  brand_voice TEXT,
  email_tone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS research_reports (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  icp_profile_id TEXT REFERENCES icp_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'completed',
  company_summary TEXT,
  person_summary TEXT,
  outreach_angle TEXT,
  missing_information TEXT NOT NULL DEFAULT '[]',
  sources_count INTEGER NOT NULL DEFAULT 0,
  signals_count INTEGER NOT NULL DEFAULT 0,
  ai_status TEXT,
  ai_model TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  providers TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_research_contact ON research_reports (contact_id);
CREATE INDEX IF NOT EXISTS idx_research_company ON research_reports (company_id);
CREATE INDEX IF NOT EXISTS idx_research_created ON research_reports (created_at);

CREATE TABLE IF NOT EXISTS research_sources (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES research_reports(id) ON DELETE CASCADE,
  company_id TEXT,
  contact_id TEXT,
  provider TEXT NOT NULL,
  source_type TEXT NOT NULL,
  title TEXT,
  url TEXT NOT NULL,
  published_at TEXT,
  snippet TEXT,
  relevance REAL NOT NULL DEFAULT 0,
  is_person_level INTEGER NOT NULL DEFAULT 0,
  retrieved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_research_sources_report ON research_sources (report_id);
CREATE INDEX IF NOT EXISTS idx_research_sources_url ON research_sources (url);

CREATE TABLE IF NOT EXISTS buying_signals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  report_id TEXT REFERENCES research_reports(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  evidence TEXT,
  source_url TEXT,
  source_title TEXT,
  published_at TEXT,
  discovered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  interpretation TEXT,
  relevance_score INTEGER NOT NULL DEFAULT 0,
  recency_score INTEGER NOT NULL DEFAULT 0,
  evidence_quality INTEGER NOT NULL DEFAULT 0,
  confidence INTEGER NOT NULL DEFAULT 0,
  priority_score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',
  ai_status TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_signals_company ON buying_signals (company_id);
CREATE INDEX IF NOT EXISTS idx_signals_contact ON buying_signals (contact_id);
CREATE INDEX IF NOT EXISTS idx_signals_type ON buying_signals (signal_type);
CREATE INDEX IF NOT EXISTS idx_signals_priority ON buying_signals (priority_score);

CREATE TABLE IF NOT EXISTS email_drafts (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT,
  icp_profile_id TEXT,
  report_id TEXT REFERENCES research_reports(id) ON DELETE SET NULL,
  signal_id TEXT REFERENCES buying_signals(id) ON DELETE SET NULL,
  product_profile_id TEXT REFERENCES product_profiles(id) ON DELETE SET NULL,
  subject TEXT,
  body TEXT,
  personalization_angle TEXT,
  supporting_evidence TEXT NOT NULL DEFAULT '[]',
  source_urls TEXT NOT NULL DEFAULT '[]',
  quality_score INTEGER NOT NULL DEFAULT 0,
  quality_checks TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  generator TEXT NOT NULL DEFAULT 'deterministic',
  ai_status TEXT,
  model TEXT,
  review_required INTEGER NOT NULL DEFAULT 1,
  word_count INTEGER NOT NULL DEFAULT 0,
  is_current INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_drafts_contact ON email_drafts (contact_id);
CREATE INDEX IF NOT EXISTS idx_drafts_status ON email_drafts (status);
CREATE INDEX IF NOT EXISTS idx_drafts_created ON email_drafts (created_at);
