-- When the careers page of a company was last checked, and what it answered.
--
-- A company that no longer shows a careers page is a company that may have
-- stopped hiring, and the workspace has to be able to say so with evidence
-- instead of guessing.

ALTER TABLE companies ADD COLUMN careers_checked_at TEXT;
ALTER TABLE companies ADD COLUMN careers_check_status TEXT;
