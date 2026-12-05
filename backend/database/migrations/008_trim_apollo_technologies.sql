-- Apollo lists hundreds of technologies for a company. Only the first
-- ones are kept, so the workspace does not fill with rows nobody reads.
DELETE FROM company_technologies
WHERE source = 'apollo'
  AND id NOT IN (
    SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY company_id ORDER BY name) AS rn
      FROM company_technologies
      WHERE source = 'apollo'
    ) WHERE rn <= 25
  );
