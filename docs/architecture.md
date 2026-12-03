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
   +-- modules/verification   field evidence, conflicts, confidence
   +-- modules/qualification  deterministic + MiniMax scoring
   +-- modules/dedupe         company and contact matching, merge history
   +-- modules/export         CSV export
   +-- modules/product        product and value proposition profiles      (Part 2)
   +-- modules/research       research agent, reports and sources         (Part 2)
   +-- modules/signals        buying-signal detection and scoring        (Part 2)
   +-- modules/ai             MiniMax research analysis                  (Part 2)
   +-- modules/outreach       email generation, quality control, approval (Part 2)
   +-- modules/dashboard      overview metrics, Part 2 dashboards
   |
   +-- workers/               SQLite backed job queue and workflow engine
          |
          +-- integrations/  wikidata, wikipedia, apollo, hunter, minimax,
          |                  website crawler, wappalyzer, dns/email verification,
          |                  apify (optional, pay-per-event Actors),
          |                  research (website, tavily, exa, firecrawl)
          |
          +-- database/       SQLite via Drizzle ORM (backend/data/opengtm.db)
```

## Database

SQLite with Drizzle ORM. Migrations are plain SQL files in `backend/database/migrations/` and are
applied by `npm run db:migrate` (tracked in the `_migrations` table, re-runnable at start-up).
They sit inside the backend service root, so a serverless bundle traces them in place - no copy
step is needed, and nothing outside the service root has to exist at build time.

| Table | Purpose |
|---|---|
| `icp_profiles` | Saved ICP definitions including per-profile scoring weights |
| `product_profiles` | Product and value proposition used to write outreach (Part 2) |
| `companies` | Discovered and enriched company records |
| `contacts` | Decision-maker records |
| `company_technologies` | Detected technologies with evidence and confidence |
| `enrichment_records` | Field level evidence: value, source, source URL, method, status, confidence |
| `email_records` | Email candidates plus every verification check result |
| `phone_records` | Phone numbers with type, source and verification status |
| `qualification_scores` | Score history (current + previous runs) per contact and ICP |
| `research_reports` | Part 2 research run: summaries, outreach angle, AI status, token usage |
| `research_sources` | Every source retrieved for a report, with its URL and published date |
| `buying_signals` | Detected signals with evidence, four scores and the interpretation |
| `email_drafts` | Part 2 drafts with quality score, the ten checks and the approval status |
| `workflow_jobs` | Background job queue with status, attempts and errors |
| `provider_usage` | Per provider call, latency, cache and failure tracking |
| `audit_logs` | Manual corrections and administrative changes |
| `suppression_list` | Opt-out and do-not-contact records |
| `merge_log` | Dedupe history: kept record, merged record, strategy |
| `http_cache` | Response cache so a field is never re-fetched needlessly |
| `app_settings` | Key/value application settings |
| `apify_runs` | Local ledger for the optional Apify runs: reservation, estimate, reported charge |

## Field level provenance

`enrichment_records` is the heart of Part 1. One row per (entity, field, source) claim:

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

Part 2 follows the same principle with `research_sources`: a URL is only part of a research report
if it was actually retrieved and stored.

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
| Buying signals | 10 (filled by the Part 2 research engine) |

Hard exclusions (excluded industries, company types, job titles) are applied first and force
`not_qualified`. Categories: 80-100 `qualified`, 60-79 `needs_review`, 0-59 `not_qualified`.
When a critical field (industry, size, geography, role) is missing the record becomes `pending`
rather than being assumed to qualify. Weights are configurable per ICP profile and via environment
variables.

With MiniMax configured the final score is `0.7 x deterministic + 0.3 x AI`. Without it the
deterministic score stands and `ai_status` records why the analysis was skipped.

### Buying signals feed back into the ICP score

The research engine stores its signals in `buying_signals`, and the qualification component
"Buying signals" (default weight 10) reads them:

```
ratio = min(1, 0.6 x (best signal priority / 100) + 0.4 x (min(3, signal count) / 3))
```

Before the research has run for a contact there are no signals, so the component scores zero and
is flagged as missing - exactly how Part 1 behaved before the research engine existed. After the
research, workflow D re-scores the contact, so the ICP score reflects the new evidence. A signal
that a human dismissed is ignored.

The scoring function stays pure: the caller collects the rows and passes a small summary
(`count`, `bestPriority`, `acceptedCount`), so the rule is testable without a database.

## Part 2: research, signals, outreach

### Research agent

`modules/research/agent.ts` runs one research pass for a **qualified** lead. Research on an
unqualified contact is refused unless the caller explicitly passes `force`.

```
qualified contact
   |
   v
integrations/research/index.ts      provider registry, each provider implements ResearchProvider
   |                                 website (always on), tavily, exa, firecrawl (optional)
   v
integrations/research/website.ts    home, blog, newsroom, careers, team pages
   |                                 -> sourceType, title, url, publishedAt, snippet
   v
research_sources                    every retrieved source, stored with its URL
   |
   v
modules/ai/analyst.ts               MiniMax reads ONLY the stored sources
   |                                 -> companySummary, personSummary, outreachAngle,
   |                                    missingInformation, citedUrls
   |                                 cited URLs are validated against research_sources;
   |                                 unknown URLs are dropped and reported as rejectedUrls
   v
research_reports                    summary, angle, AI status, token usage, missing information
```

The MiniMax prompt receives the retrieved evidence, not the open internet. It cannot introduce a
company, a metric, a case study or a URL that was not in the evidence, and the URL validator
enforces that even if the model tries.

### Buying signals

`modules/signals/detector.ts` is a **pure** function: the same sources always produce the same
signals. It detects five types from the retrieved sources:

| Type | Evidence it is built from |
|---|---|
| `hiring_expansion` | job postings on the careers page, split into revenue roles and other roles |
| `funding_announcement` | dated announcements that mention a round, raise, seed, series or investment |
| `new_leadership` | dated announcements that name a new CEO, CFO, CRO, CTO, COO or VP |
| `market_expansion` | announcements about entering a new market, region, country or segment |
| `technology_adoption` | announcements that name a technology, platform or tool |

Every signal gets four transparent scores plus a priority:

```
relevance       0-100   how close the evidence is to the product profile
                           (target department 90, target title 85, technology match 90, base 50-70)
recency         0-100   100 (< 30 days), 85 (< 90), 70 (< 1 year), 55 (< 2 years), 35 after
                           25 when the publication date is unknown - an unknown date is not recent
evidenceQuality 0-100   by source type: news 85, careers 85, blog 80, job 80,
                           profile 70, rss 70, web 60, encyclopedia 55
                           +5 with a publication date, -15 for a snippet shorter than 80 characters

confidence = round(0.40 x relevance + 0.25 x recency + 0.35 x evidenceQuality)
priority   = round(0.45 x relevance + 0.30 x recency + 0.25 x evidenceQuality)
```

The `interpretation` field is always a **hypothesis**, never a confirmed pain point. It says
"the company may be ...", and it is stored separately from the evidence so the evidence stays
checkable.

### One signal, one row

The research agent can be run more than once for a contact. A new run supersedes the **unreviewed**
signals of the previous one (`status` becomes `superseded`), so the same evidence is not counted
twice. Signals a human already accepted or dismissed are kept, because a human decision is never
silently discarded. The research reports keep the full history either way.

When the signals are counted for the ICP score, the same type from the same source URL counts
once, so re-running the research cannot inflate the score.

### Email generation and quality control

`modules/outreach/generator.ts` writes the email from the research report, the signals, the contact
record and the product profile. The prompt forbids generic introductions, invented compliments,
invented statistics and more than one business problem, and requires at least one
evidence-backed personalization point plus the source references.

Without `MINIMAX_API_KEY` a deterministic composer produces a draft from the same evidence. That
draft is stored with `generator: deterministic` and `ai_status: no_model`. It is a real, usable
draft that cites real sources - it is simply never presented as AI-written.

`modules/outreach/quality.ts` runs ten checks and turns them into a weighted 0-100 score:

| Check | Weight | Critical |
|---|---|---|
| Contains an evidence-backed personalization point | 16 | yes |
| Supporting information is sourced (every cited URL is in the research) | 16 | yes |
| No unsupported statistics or claims | 16 | yes |
| The contact is eligible for outreach (has an email address) | 6 | yes |
| The contact has not opted out | 6 | yes |
| The product is relevant to the message | 10 | no |
| Research is recent enough | 8 | no |
| The draft is not generic (at least two company specific terms) | 8 | no |
| Clear call to action | 8 | no |
| Length is appropriate | 6 | no |

A **critical** failure means the draft is wrong, not merely weak. Such a draft is marked
`review_required` and **can never be auto-approved**. The unsupported-statistics check works by
extracting every numeric claim from the body and requiring each one to appear in the stored
evidence.

### Approval

`modules/outreach/approvals.ts` is the only path that changes a draft's status.

- Approving re-runs the quality score on the edited body, so an edit cannot bypass the checks.
- A contact on the suppression list or without an email address is a **hard block**: approval
  fails, and no override exists.
- Every approval, rejection and edit is written to `audit_logs`.
- Approved drafts export as CSV.

There is no sending code in the system. The deliverable is an approved, exportable draft, and the
final send is a deliberate human action outside the tool.

## Workflow engine

Workflows A (discovery), B (enrichment), C (qualification), D (research) and E (personalization)
run as SQLite backed jobs:

- `workflow_jobs` holds the queue; the worker claims jobs atomically and retries failures with backoff.
- Workflow A discovers companies and enqueues a pipeline job per company.
- Workflow B enriches a company, then people discovery, then per-contact enrichment, then qualification.
- Workflow C scores a contact against its ICP, stores the reasoning, and enqueues a research job
  for every contact it qualifies.
- Workflow D researches the contact, stores the report and the signals, re-scores the
  contact against its ICP and enqueues the personalization job.
- Workflow E writes the draft, scores it and puts it in the approval dashboard.

The same workflow functions are exposed synchronously through the API for interactive use.
