# Architecture

## Request flow

```
Browser (Next.js 15 dashboard)
   |  /api/*  (Next rewrites proxy, so the browser never makes a cross-origin call)
   v
Fastify REST API (backend/src/api/routes.ts)
   |
   +-- modules/icp            ICP profiles and search criteria
   +-- modules/discovery      company and people discovery
   +-- modules/enrichment     waterfall enrichment (company + contact)
   +-- modules/verification  field evidence, conflicts, confidence
   +-- modules/qualification  deterministic + MiniMax scoring
   +-- modules/dedupe         company and contact matching, merge history
   +-- modules/export         CSV export
   +-- workers/               SQLite backed job queue and workflow engine
          |
          +-- integrations/  wikidata, wikipedia, apollo, hunter, minimax,
          |                  website crawler, wappalyzer, dns/email verification,
          |                  apify (optional, pay-per-event Actors)
          |
          +-- database/       SQLite via Drizzle ORM (backend/data/opengtm.db)
```

## Database

SQLite with Drizzle ORM. Migrations are plain SQL files in `database/migrations/` and are applied
by `npm run db:migrate` (tracked in the `_migrations` table, re-runnable at start-up).

| Table | Purpose |
|---|---|
| `icp_profiles` | Saved ICP definitions including per-profile scoring weights |
| `companies` | Discovered and enriched company records |
| `contacts` | Decision-maker records |
| `company_technologies` | Detected technologies with evidence and confidence |
| `enrichment_records` | Field level evidence: value, source, source URL, method, status, confidence |
| `email_records` | Email candidates plus every verification check result |
| `phone_records` | Phone numbers with type, source and verification status |
| `qualification_scores` | Score history (current + previous runs) per contact and ICP |
| `workflow_jobs` | Background job queue with status, attempts and errors |
| `provider_usage` | Per provider call, latency, cache and failure tracking |
| `audit_logs` | Manual corrections and administrative changes |
| `suppression_list` | Opt-out and do-not-contact records |
| `merge_log` | Dedupe history: kept record, merged record, strategy |
| `http_cache` | Response cache so a field is never re-fetched needlessly |
| `app_settings` | Key/value application settings |
| `apify_runs` | Local ledger for the optional Apify runs: reservation, estimate, reported charge |

## Field level provenance

`enrichment_records` is the heart of the system. One row per (entity, field, source) claim:

```
entity_type | entity_id | field        | value      | source          | method   | verification_status
company    | cmp_123   | employeeCount| 120        | company_website | observed | verified
company    | cmp_123   | employeeCount| 450        | wikipedia       | observed | conflicting
```

Rules enforced by `modules/verification/field-store.ts`:

1. A stronger, more authoritative source is never overwritten by a weaker or older one.
2. Two sources that agree raise the confidence score (capped bonus).
3. Two sources that disagree keep **both** records, mark the field `conflicting`, and the stronger
   value stays current.
4. Missing information stays `null`. It is never filled with a guess.

## Enrichment providers

`modules/enrichment/provider.ts` defines the common interface every provider implements:

```
EnrichmentProvider
  - enrichCompany(company)
  - enrichContact(contact)
  - getAvailableFields(entityType)
  - getProviderStatus()
  - getUsageInformation()
```

Built-in adapters and their default priority:

| Priority | Provider | Credentials | Supplies |
|---|---|---|---|
| 1 | `database` | none | already verified values (first in the chain, so a fresh field is never re-fetched) |
| 2 | `apollo` | `APOLLO_API_KEY` | company profile and people fields |
| 3 | `company_website` | none | description, careers page, LinkedIn URL, employee hint, target customers, technologies, published email |
| 4 | `wikipedia` | none | industry, employees, headquarters, website |

`modules/enrichment/waterfall.ts` implements the waterfall: each configured provider is queried once for
the entity, then for every missing field the cached claims are walked in priority order. The first
provider that supplies the field wins, the value is validated and compared with what is stored, and the
walk stops as soon as the field has sufficient evidence (default confidence 70).


## Optional paid providers (Apify)

The two Apify Actors sit **outside** the default chain. They are only reachable through an
explicit request, and the cost of every run passes a guardrail before a single request is sent.

```
discovery request (providers: ["google_maps_apify"])
   |
   v
integrations/apify/maps.ts        ICP -> searchStringsArray / locationQueries
   |
   v
integrations/apify/budget.ts       estimate -> reserve -> check against APIFY_BUDGET_USD
   |                                 (BudgetExceededError -> the run never starts)
   v
integrations/apify/client.ts       POST /v2/acts/{actor}/runs?maxTotalChargeUsd=<ceiling>
   |                                 -> poll -> GET /v2/datasets/{id}/items
   v
integrations/apify/budget.ts       settle with the charge Apify reports
   |
   v
modules/discovery                  normal dedupe, evidence and qualification path
```

Two properties are enforced by construction:

1. **Cost.** The estimate is reserved in `apify_runs` before the run, the same ceiling is sent to
   Apify as `maxTotalChargeUsd`, and the reported charge is written back afterwards. The ledger
   fails closed: a run that fails without reporting a charge is charged with its estimate.
2. **Provenance.** Every value keeps the source id of its Actor (`google_maps_apify`,
   `linkedin_apify`), so the evidence trail always names the source that paid for it.

## Confidence scoring

`modules/verification/confidence.ts` computes a transparent 0-100 score:

```
score = round(sourceAuthority x recencyFactor x directness) + corroborationBonus   (clamped 0-100)
```

- **Source authority**: official website 90, DNS 95, Wikipedia 80, Apollo 70, Hunter 65,
  Wappalyzer 60, inferred 40, predicted 25, manual correction 100.
  The optional Actors have their own authority: `google_maps_apify` 65 (self-reported business listing),
  `linkedin_apify` 70 (the member's own published profile).
- **Recency factor**: 1.0 (< 30 days), 0.95 (< 90 days), 0.9 (< 1 year), 0.8 (< 2 years), 0.7 after.
- **Directness**: observed 1.0, inferred 0.85, predicted 0.6.
- **Corroboration**: +8 per additional agreeing independent source, capped at +24.

The score is a weighted trust indicator, **not** a calibrated probability.

## ICP qualification

Deterministic rules score measurable fields; MiniMax (when configured) adds qualitative analysis.

| Component | Default weight |
|---|---|
| Industry match | 20 |
| Company size match | 20 |
| Geography match | 10 |
| Revenue match | 10 |
| Technology match | 15 |
| Decision-maker role | 15 |
| Buying signals | 10 (Part 2 - not scored yet) |

Hard exclusions (excluded industries, company types, job titles) are applied first and force
`not_qualified`. Categories: 80-100 `qualified`, 60-79 `needs_review`, 0-59 `not_qualified`.
When a critical field (industry, size, geography, role) is missing the record becomes `pending`
rather than being assumed to qualify. Weights are configurable per ICP profile and via environment
variables.

With MiniMax configured the final score is `0.7 x deterministic + 0.3 x AI`. Without it the
deterministic score stands and `ai_status` records why the analysis was skipped.

## Workflow engine

Workflows A (discovery), B (enrichment) and C (qualification) run as SQLite backed jobs:

- `workflow_jobs` holds the queue; the worker claims jobs atomically and retries failures with backoff.
- Workflow A discovers companies and enqueues a pipeline job per company.
- Workflow B enriches a company, then people discovery, then per-contact enrichment, then qualification.
- Workflow C scores a contact against its ICP and stores the reasoning.

The same workflow functions are exposed synchronously through the API for interactive use.
