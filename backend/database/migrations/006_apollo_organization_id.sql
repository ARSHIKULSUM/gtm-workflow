-- The Apollo organization id of a company.
-- Apollo answers the job postings and the people of a company by that id only.
ALTER TABLE companies ADD COLUMN apollo_organization_id TEXT;
CREATE INDEX IF NOT EXISTS idx_companies_apollo_org ON companies(apollo_organization_id);
