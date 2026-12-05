-- How a company is matched against a profile, and how late a funding stage
-- still counts.
--
-- "strict" asks every criterion of the profile to pass. "scored" asks that
-- no criterion fails and that the company earns at least the threshold of
-- the score, so a company that is missing a fact is judged on what is known
-- instead of being thrown away.
--
-- A profile that asks for a funding stage asks for that stage or a later
-- one, because a company that raised more money is still the company the
-- profile is looking for.

ALTER TABLE icp_profiles ADD COLUMN match_mode TEXT NOT NULL DEFAULT 'scored';
ALTER TABLE icp_profiles ADD COLUMN match_threshold INTEGER NOT NULL DEFAULT 70;
ALTER TABLE icp_profiles ADD COLUMN funding_stage_mode TEXT NOT NULL DEFAULT 'or_later';
