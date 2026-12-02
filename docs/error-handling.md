# Error handling and reliability

## Failure isolation

A failing provider never stops the pipeline.

```
company enrichment
  +-- Apollo            -> fails  -> recorded in report.errors, next provider runs
  +-- company website   -> fails  -> recorded in report.errors, next provider runs
  +-- Wikipedia lookup  -> fails  -> recorded in report.errors, field stays missing
  +-- field written only if a source returned a value
```

`enrichment_records` keeps whatever was learned before the failure, so a partial enrichment is
still useful and the next run only fills the remaining gaps.

## Request handling

| Concern | Behaviour |
|---|---|
| Timeout | `AbortController` per request, 15s default, up to 45s for heavy APIs |
| Retries | 2 retries by default, exponential backoff (500ms, 1s, 2s) plus jitter |
| Rate limits | 429 and 5xx are retried; `Retry-After` is honoured (capped at 30s) |
| Host pacing | minimum delay per host (`CRAWL_DELAY_MS`) |
| Caching | GET responses cached in `http_cache` with a 12-24 hour TTL |
| Logging | every request is recorded in `provider_usage` with latency and outcome |

## Jobs and recovery

`workflow_jobs` implements the queue: `pending -> processing -> completed | partially_completed |
failed | requires_review`.

- A failed job is retried automatically up to `max_attempts` (3) with a 30s delay between attempts.
- Once attempts are exhausted the job stays `failed` and can be restarted manually from the
  **Jobs** page (`POST /api/jobs/:id/retry`).
- A job that completes but leaves fields empty is marked `partially_completed` rather than
  `completed`, so gaps are visible.
- The worker claims jobs atomically (`UPDATE ... WHERE status = 'pending'`), so two workers cannot
  process the same job.

## Database safety

- WAL journal mode and a 5s busy timeout for concurrent access.
- Foreign keys enforced (`PRAGMA foreign_keys = ON`).
- Every field write is a single statement; the migration runner wraps each migration file in a
  transaction.
- Manual corrections are audited in `audit_logs` and merged records are tracked in `merge_log`.

## Data integrity rules

- Missing information stays `null`. It is never replaced with a plausible guess.
- A verified value is never overwritten by a weaker or older source.
- Two conflicting sources keep both records and mark the field `conflicting`.
- Predicted email addresses are stored with status `predicted` and a capped confidence of 30.
- A person is never merged on name alone: an email, a profile URL, or a matching title/location at
  the same company is required.
- Hard ICP exclusions are applied before a score is assigned.
- Contacts on the suppression list are excluded from scoring and from every CSV export.
- Records whose evidence is older than 365 days are marked `stale` and queued for a re-check by the
  worker (or manually via `POST /api/maintenance/recheck-stale`).

## API error format

```json
{ "error": "Internal server error", "detail": "..." }
```

- 4xx responses carry a safe, actionable message.
- 5xx responses never leak stack traces to the client; the detail is logged server-side.
- Unknown routes return 404 with the requested path.
