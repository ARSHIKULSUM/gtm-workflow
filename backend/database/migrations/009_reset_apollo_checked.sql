-- The companies that were marked as asked about while Apollo had no
-- credits left. Apollo answered nothing about them, so they are asked again
-- when the billing cycle turns over.
UPDATE companies
SET apollo_checked_at = NULL
WHERE apollo_checked_at IS NOT NULL
  AND apollo_organization_id IS NULL;
