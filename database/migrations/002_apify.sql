-- OpenGTM Apify run ledger (Part 1, optional providers).
-- One row per Apify Actor run. The table is the local cost ledger: the
-- estimated cost is reserved before a run starts and reconciled with the
-- actual charge reported by Apify afterwards.

CREATE TABLE IF NOT EXISTS apify_runs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved',
  unit TEXT NOT NULL,
  estimated_units INTEGER NOT NULL DEFAULT 0,
  actual_units INTEGER,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  actual_cost_usd REAL,
  max_total_charge_usd REAL,
  price_basis TEXT,
  input TEXT NOT NULL DEFAULT '{}',
  result_summary TEXT,
  apify_run_id TEXT,
  dataset_id TEXT,
  icp_id TEXT,
  company_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_apify_runs_status ON apify_runs (status);
CREATE INDEX IF NOT EXISTS idx_apify_runs_provider ON apify_runs (provider, created_at);
