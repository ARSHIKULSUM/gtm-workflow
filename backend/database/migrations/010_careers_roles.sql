-- When the roles on the careers page of a company were read, and what the
-- page said.
--
-- The sweep reads the careers page of every company once. Without a marker
-- it started at the same company every time and never got past the first
-- batch, so the pages of the other companies were never read at all.

ALTER TABLE companies ADD COLUMN careers_roles_at TEXT;
ALTER TABLE companies ADD COLUMN careers_roles_status TEXT;
ALTER TABLE companies ADD COLUMN careers_roles_count INTEGER;
