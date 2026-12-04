# The OpenGTM system, end to end

Written 2026-12-04 against the live deployment `gtm-workflow-i1j5.vercel.app` (commit `c0fa430`).
Every number below was measured on that deployment; nothing here is a plan.

---

## 1. What the system is

A **GTM intelligence workbench**. It answers one question end to end:

> Which companies fit our ICP, are they hiring revenue people right now, who runs revenue there,
> and what should we say to them — with every field traceable to the page it came from.

The design rule that makes it trustworthy: **nothing is asserted without evidence**. Every field
of every company and contact is stored with the source that produced it, the method (observed,
predicted, manual), a confidence and a verification status. A field nobody could prove stays
`null` — it is never invented.

The chain of records:

```
icp_profiles  ->  companies  ->  contacts  ->  buying_signals  ->  research_reports
                        |            |               |                    |
              enrichment_records (field evidence)  email_drafts  ->  approvals  ->  export
```

The ICP is the filter specification of the whole system. Everything else is measured against it.

---

## 2. The steps

| # | Step | What it does | Where the code lives | How to run it |
|---|------|--------------|----------------------|---------------|
| 0 | **ICP** | Country, industry, employee band, keywords, target titles, exclusions, weights, buying-signal chips | `modules/icp/icp.service.ts` | Dashboard → ICP profiles → Edit |
| 1 | **Discovery** | Finds candidate companies from free and paid sources | `modules/discovery/company-discovery.ts` | ICP page → *Discover now* (10) / *Discover (background)* (20) |
| 2 | **Enrichment (waterfall)** | Fills every missing field per provider chain | `modules/enrichment/waterfall.ts` | Company page → *Enrich now*; the job queue does it in bulk |
| 3 | **Verification** | Stores source, method, confidence, staleness for each field | `modules/verification/{field-store,confidence,staleness}.ts` | Automatic; read on the company page (*Enrichment inspector*) |
| 4 | **People discovery** | Finds people at a company (team pages, Wikipedia infobox, optional Apollo/LinkedIn) | `modules/discovery/people-discovery.ts` | Company page → *Find decision-makers* |
| 5 | **Signals** | Turns evidence into hypotheses: hiring, funding, leadership, expansion, tech adoption | `modules/signals/detector.ts` | Created by discovery and by research runs |
| 6 | **Qualification** | Scores a contact against the ICP (weighted components + hard exclusions) | `modules/qualification/qualification.ts` | Contact page → *Qualification* |
| 7 | **Research** | Collects sources per contact/company, detects signals, asks the model to interpret | `modules/research/agent.ts` | Research page / contact page |
| 8 | **Outreach** | Writes a personalised draft per contact, with quality checks | `modules/outreach/{generator,quality,approvals}.ts` | Outreach page → draft → edit → approve |
| 9 | **Suppression & export** | Opt-out list, CSV export of companies and contacts | `modules/suppression/suppression.ts`, `modules/export/export.ts` | Export page |

### The ICP filter happens in two places

**Hard rules at discovery** (`company-discovery.ts`):

- `excludedIndustries` + `excludedCompanyTypes` are matched against name + industry + sub-industry
  + description. A match means the company never reaches the workspace.
- `employeeMin` / `employeeMax` reject a candidate whose headcount is known and outside the band.
  A candidate with an unknown headcount is kept (unknown is not out of range).
- `country` decides which sources are queried and which postings count as US.
- The keywords and the revenue roles rank the candidates, because the limit of a run is applied
  after the ranking.

**Weighted score at qualification** (`qualification.ts`) — seven components with configurable
weights: industry match, company size match, geography match, revenue match, technology match,
decision-maker role, buying signals. Hard exclusions (ICP rules, excluded job titles, the
suppression list) make a contact `not_qualified` with a written reason. Thresholds: 80 =
qualified, 60 = review.

**What the filter actually removed** (measured on the live boards):

| | count |
|---|---|
| candidates from the boards + Wikipedia | 400 |
| kept by the ICP | 208 |
| excluded by an ICP rule ("consulting", "marketing agency") | 11 |
| outside the 5–200 employee band | 41 |
| no domain, so nothing to enrich | the rest |

The dashboard now shows this after every run: *"0 new companies, 10 already known, 7 filtered out
of 50 candidates — the ICP filtered: 0 by an excluded rule, 1 outside the employee range, 6 without
a domain"*.

---

## 3. What we can do today (free only, measured)

Live workspace: **328 companies, 32 hiring signals, 6 contacts, 995 verified fields, 557
unverified, 75 recorded conflicts**.

| Company source | count | what it is |
|---|---|---|
| `job_board_hn` | 110 | Hacker News "Ask HN: Who is hiring" threads |
| `job_board_remoteok` | 31 | Remote OK postings |
| `job_board_jobicy` | 10 | Jobicy postings |
| `wikidata` | 96 | encyclopedia data: website, employees, industry |
| `wikipedia` | 81 | encyclopedia articles: infobox data |

One job-board run: **556 postings → 409 companies → 210 with a proved domain → 60 hiring a
revenue role**, in 10–25 seconds, no key.

Enrichment coverage right now (of 328 companies):

| field | filled |
|---|---|
| description | 244 |
| country | 177 |
| industry | 131 |
| employee count | 19 |
| technology stack | 8 |
| careers page | 7 |

Providers that are configured: **wikidata, wikipedia, wappalyzer, dns** — and nothing else
(`/api/providers/status` shows `false` for apollo, apify, hunter, tavily, exa, firecrawl,
minimax, opencorporates).

---

## 4. The waterfall enrichment, in detail

`backend/src/modules/enrichment/waterfall.ts`. It is **per field, not per provider**:

1. **Ask once.** Every configured provider is queried once for the entity; its claims are cached.
2. **Walk the claims per field.** For every field that is still missing, the cached claims are
   walked in provider priority order and the **first provider that supplies the field wins**:
   `database` (1) → `apollo` (2, needs a key, currently skipped) → `company_website` (3) →
   `wikipedia` (4).
3. **Validate and compare.** The value is validated, compared with what is stored, and the source
   is recorded.
4. **Stop early.** The walk ends for a field as soon as the evidence is sufficient
   (threshold 70) or no provider can supply it. Fields are therefore filled by the cheapest
   source that can prove them, not by the first source that answers.
5. **Never overwrite silently.** A conflicting value is recorded next to the current one
   (75 conflicts today) and both stay in `enrichment_records`.
6. **A human wins.** A manual correction (`Save correction` on the company page) has source
   `manual` and authority 100, so it overrides a field that is already above the threshold.

Source authority: manual 100 > dns 95 > company_website 90 > wikipedia 80 > wikidata 75 >
apollo/linkedin 70 > hunter 65 > wappalyzer 60 > inferred 40 > predicted 25.

Run it: company page → *Enrich now* (`POST /api/enrichment/companies/:id`), or the queue
(`PIPELINE_COMPANY` jobs, one per company).

---

## 5. The limitations, honestly

1. **No keys means no ICP-filtered company search, no people search, no email verification, no
   model interpretation.** Apollo, Apify, Hunter and MiniMax are all off. The free sources give
   companies that are hiring, not companies that match an ICP with headcount.
2. **Headcount is the weak field: 19 of 328.** The ICP's 5–200 band can only bite on those 19.
   Seven of them are outside the band; the other 309 are unknown, so the rule cannot judge them.
3. **The job queue is the bottleneck: 645 pending enrichment jobs.** On Vercel a function lives
   ~60 s, and enriching one company crawls up to 12 pages with a delay between them, so one
   *Run queued jobs* click completes 2–4 companies and often ends in a gateway timeout. The
   worker is off on a serverless host by design (`WORKER_ENABLED=false`).
4. **Contacts are almost missing: 6 for 328 companies.** The people extractor reads team pages
   and infoboxes; Apollo and the LinkedIn actor are off. The known defect: table rows are
   sometimes parsed as people ("Chief Executive Officer Bill Green Chairman John Park…"). Fixing
   that is still open.
5. **No funding and no revenue data at all.** `fundingStage` and `revenueEstimate` have no
   enrichment provider. "Well-funded" cannot be answered from this workspace today; the ICP's
   funding chip is stored and never read.
6. **The hosted workspace is one snapshot.** Every instance restores the same SQLite snapshot from
   the hosted store, and a write is only durable once the upload completes (the flush limit was
   raised to 25 s because a 50 MB workspace needs it). Two concurrent drains on one instance
   collide by design (an in-process lock).
7. **The ICP fields that do nothing yet:** `country` does not filter stored companies,
   `fundingStage`, `businessModel`, `decisionMakerTypes` and the buying-signal chips are
   stored but never read by the pipeline. Only the exclusions, the employee band and the keyword
   ranking act today.
8. **Person-level targeting is untested at scale.** Nothing has been run against the new 151
   companies' team pages, because the queue has not been drained.

---

## 6. The GTM process we can actually perform, end to end

The realistic loop with the system as it is today, for *"companies hiring GTM engineers"*:

**Step 1 — Write the ICP.** Dashboard → ICP profiles → Edit. Industry Software/SaaS, country
United States, employees 5–200, exclude marketing agency / consulting / staffing, target titles
VP Sales … Founder. (Done.)

**Step 2 — Discover.** ICP page → *Discover now*. Free job boards first, then Wikipedia and
Wikidata. Result measured: 50 candidates → 0 new / 10 known / 7 filtered, with the ICP
breakdown shown. A background run queues the enrichment of every company it created. *(The
boards rotate: a fresh run every few hours brings new postings.)*

**Step 3 — Prove the domain.** Done inside discovery: a link of the posting that carries the
company name, the ATS slug confirmed by the page title, or the official website Wikidata knows
(with the employee count when it is there). A domain that cannot be shown is never stored.

**Step 4 — Detect the hiring signal.** Every company that opens a revenue-facing role gets a
`hiring_expansion` signal with the posting as its evidence, a priority and a confidence.
Measured: 32 signals, priority 88–92, each pointing at the live job posting.

**Step 5 — Enrich.** Company page → *Enrich now*, or drain the queue. The waterfall fills
description, industry, country, headcount, technology stack, careers URL, and published emails
and phone numbers from the company's own site, recording the source of each field.

**Step 6 — Find the people.** Company page → *Find decision-makers*. Today that reads the team
page and the Wikipedia infobox. It finds few people, and the table-row defect still produces
junk titles — this step needs the extractor fixed before it is trustworthy.

**Step 7 — Qualify.** Contact page → *Qualification*. The seven weighted components produce a
score, a category (`qualified` / `review` / `not_qualified`) and a written reason.

**Step 8 — Research and draft.** Research page → run research on a qualified contact: sources
are collected, signals are detected, and the model interprets them (no model configured today,
so the deterministic interpretation is kept and `ai_status` says so). Then the outreach page
writes a personalised draft per contact, scored for length and quality, and marks it
`review_required`.

**Step 9 — Review and export.** Edit the draft, approve it (an approved draft is locked), then
Export the approved drafts as CSV, or export the companies and contacts as CSV. The suppression
list removes opted-out addresses from every stage.

**What stays manual today:** draining the queue (each click 2–4 companies), reviewing the hiring
signals, approving the drafts, and correcting the fields the website does not publish.

### The honest summary

The system can already **find real companies that are hiring revenue roles right now, prove who
they are, show why, and hand a reviewer an evidenced shortlist** — that is the loop that works
end to end today, on free sources, in about ten seconds per discovery run.

It cannot yet **rank those companies by size or funding** (no headcount, no funding provider),
**find the hiring managers reliably** (people extraction is weak and no key-less people source
exists), or **send anything** (approvals and exports are the end of the line, by design).

---

## 7. The next four moves, in order of value

1. **Make the queue drain work.** Either a Vercel cron that hits `POST /api/jobs/run` every
   minute, or a per-request deadline inside the enrichment so a cycle always finishes inside the
   function limit. Without this, 645 queued enrichments never happen.
2. **Add one key: Apollo.** It is the only provider that gives ICP-filtered company search
   *and* people with emails — the two gaps above.
3. **Fix the people extractor** and stop treating table rows as people.
4. **Add a funding source**, so "well-funded" can be answered at all.
