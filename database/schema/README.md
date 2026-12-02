# Database schema

The canonical schema lives in `backend/src/database/schema.ts` (Drizzle ORM). The SQL files in
`database/migrations/` are what the backend actually applies at start-up.

| Table | Purpose | Key relationships |
|---|---|---|
| `icp_profiles` | Saved ICP definitions with per-profile scoring weights | parent of `qualification_scores` |
| `companies` | Discovered and enriched company records | parent of `contacts`, `company_technologies`, `email_records`, `phone_records` |
| `contacts` | Decision-maker records | belongs to `companies`, parent of `email_records`, `phone_records`, `qualification_scores` |
| `company_technologies` | Detected technologies with evidence and confidence | belongs to `companies` |
| `enrichment_records` | Field level evidence: value, source, source URL, method, status, confidence | polymorphic on (entity_type, entity_id) |
| `email_records` | Every email candidate plus each verification check result | belongs to `contacts` or `companies` |
| `phone_records` | Phone numbers with type, source URL and verification status | belongs to `contacts` or `companies` |
| `qualification_scores` | Score history per contact and ICP, current row flagged | belongs to `contacts`, `companies`, `icp_profiles` |
| `workflow_jobs` | Background job queue with status, attempts and error text | - |
| `provider_usage` | Per provider call, latency, cache flag and outcome | - |
| `apify_runs` | Local ledger for optional Apify runs: reservation, estimate, reported charge | - |
| `audit_logs` | Manual corrections, deletions and merges | - |
| `suppression_list` | Opt-out list (never enriched, scored or exported) | - |
| `merge_log` | Dedupe history: kept record, merged record, strategy | - |
| `http_cache` | HTTP response cache so a field is never fetched twice | - |
| `app_settings` | Key/value application settings | - |

## Conventions

- Primary keys are prefixed strings (`cmp_`, `con_`, `enr_`, `eml_`, `phn_`, `qual_`, `job_`).
- Timestamps are ISO 8601 strings.
- JSON columns (arrays and objects) are stored as text and mapped by Drizzle.
- Boolean columns are stored as 0/1 integers.
- `is_current` flags the record that currently represents a field; superseded rows are kept.

## Applying migrations

```bash
npm run db:migrate          # apply pending migrations
npm run db:reset -w backend # drop and recreate everything
```
