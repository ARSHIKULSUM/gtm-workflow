-- When Apollo was asked about a company for the last time.
-- A company that Apollo does not know must not be asked again and again,
-- because every question costs a credit.
ALTER TABLE companies ADD COLUMN apollo_checked_at TEXT;
