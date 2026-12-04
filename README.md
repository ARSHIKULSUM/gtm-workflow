# OpenGTM

**AI-powered GTM intelligence system - Part 1: lead discovery, multi-source enrichment,
verification and ICP qualification. Part 2: AI research, buying-signal detection and personalised
outreach with human approval.**

OpenGTM turns an Ideal Customer Profile (ICP) into a clean, evidence-backed pipeline:

1. **Part 1** finds the companies and the decision-makers, enriches every field from multiple
   sources, verifies it, deduplicates it and scores it against the ICP.
2. **Part 2** researches the qualified leads, detects buying signals in what it finds, and writes a
   personalised email that a human approves before anything is sent.

Every field keeps its source, retrieval date, verification status and confidence score, so a human
can always answer "where did this come from?".

---

## What works today

### Part 1 - discovery, enrichment, qualification

| Capability | Implementation |
|---|---|
| ICP configuration | Full CRUD with company, contact and buying-signal criteria stored in SQLite |
| Company discovery | Free job boards (Remote OK, Jobicy, Hacker News hiring threads), Wikidata (MediaWiki API), Wikipedia (categories + search + infobox), Apollo (optional), Apify Google Maps Actor (optional, opt-in) |
| Decision-maker discovery | Company team/leadership pages, Wikipedia infobox key people, Apollo (optional), Apify LinkedIn Actor (optional, opt-in and labelled) |
| Waterfall enrichment | Per-field provider chain, evidence tracking, conflict detection, no silent overwrites |
| Website enrichment | Cheerio parsing of homepage, about, team, careers, pricing, contact pages |
| Technology detection | Wappalyzer (3,900+ technology database) plus a deterministic signature rule set |
| Email discovery & verification | Published addresses, provider search, pattern inference, DNS/MX/role/disposable checks |
| Phone enrichment | Published company and personal numbers with type classification |
| Deduplication | Domain, normalised name, email and profile URL matching with merge history |
| ICP qualification | Deterministic rule scoring (configurable weights) plus optional MiniMax qualitative analysis |
| Dashboard | Overview metrics, company and contact tables, filters, enrichment inspector, CSV export |

### Part 2 - research, signals, outreach

| Capability | Implementation |
|---|---|
| Product & value proposition | Profile CRUD: use cases, problems solved, key benefits, differentiators, features, case studies, value proposition, CTA, brand voice, tone |
| Research agent | Company website, blog, newsroom and careers extraction plus optional Tavily / Exa / Firecrawl adapters, every source stored with its URL |
| AI research analysis | MiniMax produces company summary, person summary, outreach angle and missing information from the retrieved evidence only |
| Buying-signal detection | Five signal types - hiring expansion, funding announcement, new leadership, market expansion, technology adoption - with relevance, recency, evidence quality, confidence and priority scores |
| Personalised email generation | MiniMax writes from the research and the product profile; a deterministic fallback composer is used when no model is configured |
| Quality control | 10 checks, a weighted 0-100 score and a critical-failure flag that can never be auto-approved |
| Human approval | Review, approve, reject and regenerate in the dashboard; approved drafts export to CSV. **Sending is not implemented.** |
| Part 2 dashboards | Research overview, per-lead research detail with sources and signals, outreach queue with filters |

---

## Quick start

```bash
git clone <repo> && cd opengtm
npm install                 # installs the backend and frontend workspaces (Node 22+, no compiler needed)
cp backend/.env.example backend/.env   # optional - every key is optional
npm run db:migrate          # creates backend/data/opengtm.db
npm run seed                # optional: example ICP profile

npm run dev                 # both: API on http://localhost:4000 and dashboard on http://localhost:3000
# or, in two terminals:
npm run dev:api             # API on http://localhost:4000
npm run dev:web             # dashboard on http://localhost:3000
```

Then open <http://localhost:3000>, create an ICP profile and press **Discover**.

The dashboard on port 3000 is only the user interface: every number on the screen comes from the API
on port 4000, which the frontend reaches through a proxy. Start both. If the page shows a red
"Could not reach the OpenGTM API" banner, the backend is not running.

A fresh clone has an empty database on purpose: `backend/data/opengtm.db` is not part of the
repository, so the dashboard starts with zeros and says so. Fill it with real data in one command:

```bash
npm run demo:loom -w backend     # about four minutes: it crawls public pages
```

Run the whole Part 1 pipeline once with real public data:

```bash
npm run demo -w backend -- --count 6
```

The demo performs real HTTP requests against Wikipedia, Wikidata and company websites, so it takes a
few minutes: crawling is polite by default (`CRAWL_DELAY_MS=1200`, `ENRICHMENT_MAX_PAGES=12`).
Lower both values for a faster, less polite run.

Run the Part 2 chain against any company domain:

```bash
npm run demo:part2 -w backend -- --domain customer.io
```

If the company is not in the database yet the demo adds it, enriches it from its public website
and finds a decision-maker first, so the run always works on real data. It then researches the
company, stores the sources, detects buying signals, writes a draft, scores it and sends it to
the approval step. If the company publishes nothing that qualifies as a signal, it says so and
writes no email - it never invents one.

Run the full GTM service demo (business setup, qualification, research, draft, approval) on two
real accounts:

```bash
npm run demo:loom -w backend
```

It writes the ICP and the product profile of the service, scores the leads, researches the ones
that are ready, detects buying signals, writes a personalised draft and approves it. The walkthrough
plan for a screen recording is in [docs/loom-runbook.md](docs/loom-runbook.md).

Run the test suite:

```bash
npm test -w backend
```

Verify the running system (starts the API, exercises every endpoint, restarts it and checks that the
data survives):

```bash
npm run smoke
```

---

---

## Deploy on Vercel (one project, two services)

The repository deploys as **one Vercel project with two services**. `vercel.json` in the repository
root is the whole configuration:

| Service | Root | Public | What it serves |
|---|---|---|---|
| `frontend` | `frontend/` | yes - every path (`/(.*)`) | the Next.js dashboard, plus the `/api/*` proxy to the backend |
| `backend` | `backend/` | no - internal only | the Fastify API |

Each service installs its own dependencies inside its own root (`backend/package-lock.json` and
`frontend/package-lock.json`), because a function bundle only contains files from inside the
service root: with the dependencies in the repository's `node_modules` the bundle had no
`fastify` in it and the function died with `Cannot find package 'fastify'` on every request.
Neither service sets `outputDirectory` - the framework preset owns the function output, and
overriding it replaces the bundled function files with a plain directory.

The backend service runs on the plain Node.js runtime with an explicit `entrypoint`
(`backend/index.cjs`). The Fastify framework preset brings its own runtime wrapper, and that
wrapper is what kept failing to invoke the function; the application is Fastify either way.

The frontend calls the backend over a **service binding**, declared on the calling service:

```json
"bindings": [
  { "type": "service", "service": "backend", "format": "url", "env": "BACKEND_URL" }
]
```

Vercel injects the internal URL of the backend into `BACKEND_URL` **at runtime, inside the
function only** - never during a build and never in middleware. That is why the proxy is a route
handler (`frontend/app/api/[...path]/route.ts`) and not a rewrite in `next.config.mjs`: it reads
the bound variable when a request arrives, forwards `/api/*` to the backend, and the browser only
ever talks to one origin.

The entrypoint is `backend/index.cjs` - at the root of the service, so the function's handler is
`index.cjs`. It is CommonJS, because the runtime may load the handler with `require()` or with
`import()` and a `.cjs` file is CommonJS in both cases. A CommonJS handler means the node builder
compiles the service with the CommonJS output format, where a **top level await is not allowed** -
the build check compiles every file in that format and fails the build when one uses it. It starts
listening **before** the
application is loaded, and imports nothing but `node:http` itself. Vercel's runtime grabs the server it finds listening and waits at most one
second for it, while loading the whole application (routes, database, integrations - about a
thousand modules) takes longer than that - so the server starts first and the application is
loaded in the background. A request that arrives in the meantime waits for the application
instead of reaching an empty server, and a failure while starting it - a native module that did
not build, a migration that cannot be applied - is reported by the API itself (HTTP 503 with the
reason) instead of an opaque `FUNCTION_INVOCATION_FAILED`.

Do **not** set `BACKEND_URL` in the project environment variables: a manually set value wins over
the binding and the proxy would call the wrong host. Use `API_PROXY_TARGET` for local development.

Two Vercel-specific behaviours are handled in the code:

- **Database**: the filesystem of a function is read-only except `/tmp`, and that directory does
  not survive a cold start, so `DATABASE_URL` defaults to `/tmp/opengtm.db` on Vercel. To keep the
  data between cold starts, set `DATABASE_SYNC_URL` and `DATABASE_AUTH_TOKEN` in the project
  environment to a hosted libSQL database (Turso): the backend stores a packed snapshot there after
  every write and puts it back when the function starts. A cold start that cannot reach the store
  starts empty and never uploads, so it cannot replace the stored workspace - see
  [docs/setup.md](docs/setup.md#deploy-on-vercel).
- **Background worker**: a function is not a long-lived process, so `WORKER_ENABLED` defaults to
  `false` on Vercel. Run work through the explicit `POST /api/discovery/companies/run`,
  `POST /api/research/run` and `POST /api/research/:contactId/run` endpoints instead.

Test the whole topology locally with the Vercel CLI, which injects the binding the same way:

```bash
npx vercel dev
```
## The Part 2 chain

```
qualified lead
   -> research (company site, blog, newsroom, careers + optional Tavily/Exa/Firecrawl)
   -> sources stored with their URL
   -> MiniMax analysis (summary, outreach angle, missing information)
   -> buying signals detected and scored
   -> email written from the research and the product profile
   -> 10 quality checks -> score + critical-failure flag
   -> approval dashboard -> human approves, rejects or regenerates
   -> CSV export of approved drafts
```

The steps run as background jobs (workflow D and workflow E) or synchronously through the API. Two
rules hold everywhere in Part 2:

- **Nothing is invented.** Company data, signals, statistics, case studies and URLs come from the
  retrieved sources or they stay `null`. A source URL the model returns is only kept when it is
  actually in the stored research; the rest are dropped and reported.
- **Nothing is sent.** A draft stops at the approval dashboard. A critical quality failure can never
  be auto-approved, and a contact on the suppression list or without an email address cannot be
  approved at all.

---

## Zero-cost operation

The system is fully functional with **no API keys**. Public, key-free sources are used by default:

- Free job boards: Remote OK, Jobicy and the monthly Hacker News "who is hiring" threads, which
  name the companies that hire now and the revenue roles they open
- Wikipedia and Wikidata MediaWiki APIs (company articles, infobox data, leadership)
- Public company websites (about, team, careers, contact pages, blog, newsroom)
- DNS and MX lookups through Node.js
- Wappalyzer's open-source technology database

Optional providers (Apollo, Hunter, Tavily, Exa, Firecrawl, MiniMax, OpenCorporates) are activated
only when their key is present in `backend/.env`. Every adapter degrades gracefully: a missing or
failing provider is recorded and the pipeline continues with the remaining sources.

**MiniMax is optional and its absence is visible.** Without `MINIMAX_API_KEY` the research and
signal engine still runs on deterministic rules, and outreach is written by a fallback composer that
is labelled `generator: deterministic` and `ai_status: no_model`. Rule-based output is never
presented as AI output.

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

### Agent Reach: a local bridge for what a request cannot reach

[Agent Reach](https://github.com/Panniantong/Agent-Reach) is a command line tool with a real browser
that reaches what a plain HTTP request cannot: job postings, videos, posts behind a login. It cannot
run inside a function, so it runs on a machine you control and `backend/scripts/agent-reach-worker.mjs`
bridges it to the backend over HTTP.

- It is a research provider, so what it finds becomes evidence and the existing signal engine decides
  what it means. Job postings become `hiring_expansion` signals, with the same rule the careers pages
  already use.
- It is off until `AGENT_REACH_ENABLED=true` and `AGENT_REACH_URL` point at the worker. The worker
  requires `AGENT_REACH_TOKEN` as well, because it stands in for a logged in session.
- `AGENT_REACH_CHANNELS` picks the channels (default `linkedin,youtube`) and
  `AGENT_REACH_MAX_REQUESTS_PER_RUN` caps how many commands one run may spend.
- Every item keeps the source id `agent_reach`, and a posting that names another company is dropped.
- A login is optional. When the session route answers `NEED_LOGIN` or `NEED_SETUP`, the channel is asked
  again over its public route, which reads the same pages without an account. Those items are stored
  under the source id `agent_reach_public`, so the evidence trail shows that no account was involved.
  A public item is only kept when its title names the company, because a public search returns postings
  of many companies.

---

## Documentation

- [docs/architecture.md](docs/architecture.md) - modules, data flow, scoring model, Part 2 chain
- [docs/setup.md](docs/setup.md) - installation, configuration, first run
- [docs/api-integrations.md](docs/api-integrations.md) - every provider, key, limits and fallbacks
- [docs/error-handling.md](docs/error-handling.md) - retries, timeouts, failures and recovery
- [docs/loom-runbook.md](docs/loom-runbook.md) - the recording plan for the GTM service demo

---

## Repository layout

```
opengtm/
  backend/            Node.js + TypeScript REST API, background workers, SQLite (Drizzle ORM)
    src/
      api/            Fastify routes
      modules/        icp, discovery, enrichment, verification, qualification, dedupe,
                      product, research, signals, outreach, dashboard
      integrations/   wikidata, wikipedia, jobboards, apollo, hunter, minimax, website,
                      tech, dns, apify (optional), research (website, tavily, exa, firecrawl)
      workers/        job queue, workflows A-E, worker loop
      database/       Drizzle schema and client
    database/         SQL migrations applied by the backend
    tests/            Vitest suite (139 tests)
    scripts/          demo-part1.ts, demo-part2.ts, demo-loom.ts - end-to-end runs against live sources
  frontend/           Next.js 15 + React 19 + Tailwind dashboard
  vercel.json         Multi-service Vercel project: frontend (public) + backend (internal)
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
- Source URLs are stored for every collected field and for every research source; opt-outs can be
  added to the suppression list and a suppressed contact can never be drafted or approved.
- Personal data can be deleted per contact, and every database export is available as CSV.
