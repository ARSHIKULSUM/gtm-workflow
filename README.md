# OpenGTM

**AI-powered GTM intelligence system - Part 1: lead discovery, multi-source enrichment, verification and ICP qualification.**

OpenGTM turns an Ideal Customer Profile (ICP) into a clean, evidence-backed database of qualified
companies and decision-makers. Every field keeps its source, retrieval date, verification status
and confidence score, so a human can always answer "where did this come from?".

This repository contains **Part 1 only**. Part 2 (AI research, buying signals and personalised
outreach) is intentionally not implemented yet - the Part 1 modules are independently testable and
consume qualified records through stable interfaces so Part 2 can be added on top.

---

## What works today

| Capability | Implementation |
|---|---|
| ICP configuration | Full CRUD with company, contact and buying-signal criteria stored in SQLite |
| Company discovery | Wikidata (MediaWiki API), Wikipedia (categories + search + infobox), Apollo (optional), Apify Google Maps Actor (optional, opt-in) |
| Decision-maker discovery | Company team/leadership pages, Wikipedia infobox key people, Apollo (optional), Apify LinkedIn Actor (optional, opt-in and labelled) |
| Waterfall enrichment | Per-field provider chain, evidence tracking, conflict detection, no silent overwrites |
| Website enrichment | Cheerio parsing of homepage, about, team, careers, pricing, contact pages |
| Technology detection | Wappalyzer (3,900+ technology database) plus a deterministic signature rule set |
| Email discovery & verification | Published addresses, provider search, pattern inference, DNS/MX/role/disposable checks |
| Phone enrichment | Published company and personal numbers with type classification |
| Deduplication | Domain, normalised name, email and profile URL matching with merge history |
| ICP qualification | Deterministic rule scoring (configurable weights) plus optional MiniMax qualitative analysis |
| Dashboard | Overview metrics, company and contact tables, filters, enrichment inspector, CSV export |

---

## Quick start

```bash
git clone <repo> && cd opengtm
npm install                 # installs the backend and frontend workspaces
cp backend/.env.example backend/.env   # optional - every key is optional
npm run db:migrate          # creates backend/data/opengtm.db
npm run seed                # optional: example ICP profile

npm run dev:api             # API on http://localhost:4000
npm run dev:web             # dashboard on http://localhost:3000
```

Then open <http://localhost:3000>, create an ICP profile and press **Discover**.

Run the whole pipeline once with real public data:

```bash
npm run demo -w backend -- --count 6
```

The demo performs real HTTP requests against Wikipedia, Wikidata and company websites, so it takes a
few minutes: crawling is polite by default (`CRAWL_DELAY_MS=1200`, `ENRICHMENT_MAX_PAGES=12`).
Lower both values for a faster, less polite run.

Run the test suite:

```bash
npm test -w backend
```

Verify the running system (starts the API, exercises every endpoint, restarts it and checks that the
data survives):

```bash
npm run smoke
```

Capture dashboard screenshots with real data (requires `npm run dev:api` and `npm run dev:web`):

```bash
npm run screenshots
```

---

## Zero-cost operation

The system is fully functional with **no API keys**. Public, key-free sources are used by default:

- Wikipedia and Wikidata MediaWiki APIs (company articles, infobox data, leadership)
- Public company websites (about, team, careers, contact pages)
- DNS and MX lookups through Node.js
- Wappalyzer's open-source technology database

Optional providers (Apollo, Hunter, Tavily, Exa, Firecrawl, MiniMax, OpenCorporates) are activated
only when their key is present in `backend/.env`. Every adapter degrades gracefully: a missing or
failing provider is recorded and the pipeline continues with the remaining sources.

### Apify: optional, opt-in, and capped at the free credit

Two Apify Actors are integrated as optional providers: the Google Maps Actor (company discovery,
$0.70 per 1,000 places) and the LinkedIn Actor (company pages and profiles, $2.80 per 1,000
profiles).

- They never run automatically. A discovery request has to name them explicitly.
- The LinkedIn Actor needs an additional `APIFY_LINKEDIN_ENABLED=true` and keeps its own
  `linkedin_apify` source id in the field evidence trail.
- Every run is priced before it starts, reserved against `APIFY_BUDGET_USD` (default 5.00) and
  capped by the platform itself through `maxTotalChargeUsd`. A run that does not fit into the
  remaining budget is refused before it starts.
- A live run needs a real `APIFY_TOKEN`. The adapters are covered by unit tests against recorded
  Actor output fixtures and a local fake of the Apify REST API.

---

## Documentation

- [docs/architecture.md](docs/architecture.md) - modules, data flow, scoring model
- [docs/setup.md](docs/setup.md) - installation, configuration, first run
- [docs/api-integrations.md](docs/api-integrations.md) - every provider, key, limits and fallbacks
- [docs/error-handling.md](docs/error-handling.md) - retries, timeouts, failures and recovery

---

## Repository layout

```
opengtm/
  backend/            Node.js + TypeScript REST API, background workers, SQLite (Drizzle ORM)
    src/
      api/            Fastify routes
      modules/        icp, discovery, enrichment, verification, qualification, dedupe
      integrations/   wikidata, wikipedia, apollo, hunter, minimax, website, tech, dns, apify
      workers/        job queue, workflows A/B/C, worker loop
      database/       Drizzle schema, client, migrations
    tests/            Vitest suite (76 tests)
    scripts/          demo-part1.ts - end-to-end run against live sources
  frontend/           Next.js 15 + React 19 + Tailwind dashboard
  database/           SQL migrations applied by the backend
  workflows/          Workflow definitions for n8n or the built-in worker
  docs/               Architecture, setup, integrations, error handling
```

---

## Data and privacy

- Secrets live in `backend/.env` and are never sent to the browser.
- Only public pages are fetched, honouring `robots.txt`, with page limits and rate limiting.
- No authentication bypass, no paywall circumvention, no private profile scraping.
- The optional LinkedIn Actor is opt-in twice, only returns publicly published profile data and
  labels every value with its own source id.
- Source URLs are stored for every collected field; opt-outs can be added to the suppression list.
- Personal data can be deleted per contact, and every database export is available as CSV.
