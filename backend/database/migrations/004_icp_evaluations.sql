-- The judgement of every company against every ICP profile.
--
-- The verdicts are kept so a company can say why it passed or failed, and so
-- the funnel of a profile can be rebuilt without running the whole pipeline
-- again.

CREATE TABLE IF NOT EXISTS company_icp_evaluations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  icp_profile_id TEXT NOT NULL REFERENCES icp_profiles(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  verdict TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  criteria TEXT NOT NULL DEFAULT '[]',
  passed INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  unknown_count INTEGER NOT NULL DEFAULT 0,
  judged INTEGER NOT NULL DEFAULT 0,
  excluded_reason TEXT,
  evaluated_at TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_eval_company ON company_icp_evaluations(company_id);
CREATE INDEX IF NOT EXISTS idx_eval_icp ON company_icp_evaluations(icp_profile_id);
CREATE INDEX IF NOT EXISTS idx_eval_icp_company ON company_icp_evaluations(icp_profile_id, company_id);
