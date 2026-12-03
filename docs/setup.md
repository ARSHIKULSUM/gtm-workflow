# Setup

## Requirements

- Node.js 22 or newer (verified on 22.19 and 26.14; `.nvmrc` pins 22)
- npm 10 or newer
- No database server, no Docker, no paid accounts and **no C++ toolchain**

The SQLite driver (`better-sqlite3`) ships prebuilt binaries for macOS, Linux
and Windows inside the package, so `npm install` never compiles anything.

## Install

```bash
cd opengtm
npm install
npm run db:migrate
```

`npm install` covers both workspaces (`backend`, `frontend`). The SQLite file is created at
`backend/data/opengtm.db`. Migration `003_part2.sql` creates the five Part 2 tables
(`product_profiles`, `research_reports`, `research_sources`, `buying_signals`, `email_drafts`).

## Configure

```bash
cp backend/.env.example backend/.env
```

Every variable is optional. Without any key the system still discovers companies from Wikipedia
and Wikidata, crawls their public websites, detects technologies, verifies email domains with DNS
and MX, scores leads deterministically, researches a company from its own pages and detects buying
signals with the deterministic engine.

Add keys only for the providers you actually want to use:

```bash
MINIMAX_API_KEY=...      # qualitative ICP analysis, research interpretation, email writing
APOLLO_API_KEY=...       # Apollo people and company search
HUNTER_API_KEY=...       # published mailbox discovery and verification
TAVILY_API_KEY=...       # optional web search for research
EXA_API_KEY=...          # optional web search for research
FIRECRAWL_API_KEY=...    # optional page extraction for research
APIFY_TOKEN=...          # optional Apify Actors (see below)
```

Never commit `backend/.env`. It is git-ignored and is read only by the backend process.

### Optional: MiniMax

MiniMax is used for qualitative work only - it interprets the research evidence, interprets the
buying signals and writes the email. It never decides which leads qualify, never filters, sorts or
deduplicates, and never invents a source.

Without the key the system still works:

| Step | With MiniMax | Without MiniMax |
|---|---|---|
| ICP qualification | `0.7 x deterministic + 0.3 x AI` | deterministic score only, `ai_status` records why |
| Research analysis | summary, person summary, outreach angle, missing information | `ai_status: no_model`, no interpretation is invented |
| Buying signals | detected from evidence, interpreted by the model | detected from evidence, `interpretation` stays `null` |
| Email | written by the model | written by the fallback composer, labelled `generator: deterministic`, `ai_status: no_model` |

The fallback is always labelled. It is never presented as AI output.

### Optional: the Apify providers

`APIFY_TOKEN` enables two optional Actors:

| Provider id | Actor | Price | Purpose |
|---|---|---|---|
| `google_maps_apify` | `vortex_data/google-maps` | $0.70 per 1,000 places | company discovery from local business listings |
| `linkedin_apify` | `bebity/linkedin-premium-actor` | $2.80 per 1,000 profiles | company pages and decision-maker profiles |

Rules that apply to both:

- They are **opt-in per run**. A discovery request has to name the provider, they are never part of
  the default chain.
- The LinkedIn Actor additionally needs `APIFY_LINKEDIN_ENABLED=true`. It is off by default and
  every value it produces keeps the `linkedin_apify` source id.
- **Only the free credit is used.** `APIFY_BUDGET_USD` (default 5.00) is the hard ceiling for the
  deployment. Each run is estimated before it starts, the estimate is reserved in the local
  ledger, and the same ceiling is handed to Apify as `maxTotalChargeUsd` so the platform stops a
  run that would exceed it. A run that does not fit into the remaining budget never starts.
- The remaining credit of the account is read from the Apify API and shown under
  **Settings -> Apify** together with the local ledger.

### Optional: Agent Reach (a local bridge for what a request cannot reach)

[Agent Reach](https://github.com/Panniantong/Agent-Reach) is a command line tool that gives an agent
access to what a plain HTTP request cannot reach: job postings, videos, posts behind a login. It is
neither a database nor an API: it drives a real browser and uses the sessions of the person who
logged in.

That is why it cannot run inside a Vercel function. It runs on a machine you control, and a small
worker bridges it to the backend over HTTP:

```bash
# on the machine that holds the browser session
git clone https://github.com/Panniantong/Agent-Reach.git
cd Agent-Reach && agent-reach setup
node /path/to/opengtm/backend/scripts/agent-reach-worker.mjs
```

The worker prints the address it listens on and a token. Put these three variables in the
environment of the backend:

```bash
AGENT_REACH_ENABLED=true
AGENT_REACH_URL=http://<address of the worker>
AGENT_REACH_TOKEN=<the token the worker printed>
```

The token is not optional decoration. The worker stands in for a logged in session, so it refuses
every request that does not carry it, and it refuses to bind to anything but the loopback address
unless `AGENT_REACH_WORKER_ALLOW_REMOTE=true`.

**A deployment on Vercel cannot reach `127.0.0.1` on your machine.** Give the worker an address that
the deployment can reach, with a tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:8787
```

The tunnel prints a public address; use that one for `AGENT_REACH_URL`. The token is what keeps the
bridge closed, so keep it secret.

**A LinkedIn login is optional.** Job postings are behind a login for the full result, so run this
on the machine that holds the browser session if you want the complete list:

```bash
agent-reach login linkedin
```

Without that login the pipeline still works. When a channel answers `NEED_LOGIN` or `NEED_SETUP`, the
backend asks it again over its **public route**, which reads the same pages without an account. Those
items are stored under the source id `agent_reach_public`, so the evidence trail shows that no
account was involved. A public item is only kept when its title names the company.

`agent-reach doctor` shows which channels are ready, which need to be added with `agent-reach add
<channel>` and which are still unverified.

The `github` channel uses the GitHub API without a token, which allows 60 requests an hour. A token
removes that ceiling: `agent-reach configure github-token <token>`.

What it is used for: it is a **research provider**, so what it finds becomes evidence and the
existing signal engine decides what that evidence means. The channel `linkedin` turns job postings
into `hiring_expansion` signals, with the same rule the careers pages already use: two revenue-facing
roles at the company are the trigger.

| Channel | What it collects | Source type |
|---|---|---|
| `linkedin` | job postings of the company | `job` |
| `boss` | job postings from a job board that needs a session | `job` |
| `youtube` | videos and talks, such as a founder on a podcast | `web` |
| `reddit` | posts that mention the company | `web` |
| `twitter` | posts that mention the company | `web` |
| `xiaohongshu` | notes that mention the company | `web` |
| `github` | repositories of the company | `web` |

Rules that apply:

- It is **off by default**: it only runs when `AGENT_REACH_ENABLED=true` and `AGENT_REACH_URL` is set.
- `AGENT_REACH_CHANNELS` (default `linkedin,youtube`) says which channels may be used. A channel this
  build does not know is reported under `unknownChannels`, not silently ignored.
- `AGENT_REACH_MAX_REQUESTS_PER_RUN` (default 6) caps how many commands one research run may spend,
  because every command touches a platform that can rate-limit or block.
- Every item keeps the source id `agent_reach`, so the evidence trail shows where a signal came from.
  An item that was read over a public route keeps the source id `agent_reach_public` instead: no
  account was involved in reading it.
- A job posting that names another company is dropped: it would become a false hiring signal.
- The worker runs **one command at a time**, because the browser behind Agent Reach is shared, and it
  binds to the loopback address unless `AGENT_REACH_WORKER_ALLOW_REMOTE=true`.
- `GET /api/agent-reach/status` shows the channels, the limits and whether the worker answers.

## Run

```bash
npm run dev:api   # http://localhost:4000  - REST API + background worker
npm run dev:web   # http://localhost:3000  - dashboard
```

The dashboard proxies `/api/*` to the backend at runtime (`frontend/app/api/[...path]/route.ts`),
so no CORS configuration is required. The proxy uses `API_PROXY_TARGET` when it is set, and
`npm run dev` sets it for you.

## Deploy on Vercel

The repository is configured as a **multi-service Vercel project**; `vercel.json` in the repository
root is the whole configuration:

| Service | Root | Public | Purpose |
|---|---|---|---|
| `frontend` | `frontend/` | yes - every path (`/(.*)`) | Next.js dashboard; proxies `/api/*` to the backend |
| `backend` | `backend/` | no - internal only | Fastify API |

The frontend declares a **service binding** to the backend:

```json
{ "type": "service", "service": "backend", "format": "url", "env": "BACKEND_URL" }
```

The binding is injected into the frontend service at runtime, inside the function only. It is never
available during a build and never in middleware, which is why the proxy is a route handler
(`frontend/app/api/[...path]/route.ts`) and not a rewrite in `next.config.mjs`.

Rules and gotchas:

- **Each service installs its own dependencies.** A function bundle only contains files from
  inside the service root, so the backend installs into `backend/node_modules` from
  `backend/package-lock.json` and the frontend installs into `frontend/node_modules` from
  `frontend/package-lock.json`. Neither service uses the workspace `node_modules` of the
  repository root. With the dependencies in the repository root the bundle had no `fastify`, and
  the function failed on every request with `Cannot find package 'fastify'`.
  Regenerate a lockfile with `npm install --package-lock-only --workspaces=false --include=dev` in
  the service directory whenever one of its dependencies changes, and keep the root lockfile in
  sync.
- **The server starts listening before the application is loaded.** Vercel's runtime grabs the
  server it finds listening and waits at most **one second** for it. Importing the whole
  application (routes, database, integrations - about a thousand modules) takes longer than
  that, so the entrypoint listens first, loads the application in the background, and a request
  that arrives in the meantime waits for it. Loading the application before listening is what
  made every request fail with `FUNCTION_INVOCATION_FAILED`: the runtime gave up before the
  server existed. Keep the entrypoint (`backend/index.cjs`) free of application imports.
- **No top level await in the backend.** The node builder compiles the service with the
  CommonJS output format, and a top level await cannot be compiled that way: the build fails with
  "Top-level await is currently not supported with the 'cjs' output format". The build check
  compiles every source and compiled file in that format, so the build stops with the same message
  before the deployment does. The stored database is put back from
  `startApplication()` in `backend/src/application.ts` for that reason.
- **A startup failure is reported, not hidden.** A failure while starting the application (a
  native module that did not build, a migration that cannot be applied) comes back as HTTP 503
  with the reason, instead of a generic `FUNCTION_INVOCATION_FAILED`. The entrypoint also keeps
  the process alive when something throws outside the request handler, because a dead process is
  what turns every request into an unexplained `FUNCTION_INVOCATION_FAILED`.
- **Never set `BACKEND_URL` yourself.** A manually set environment variable wins over the binding
  and the proxy would call the wrong host. Use `API_PROXY_TARGET` for local development.
- **The database needs a hosted store to survive a cold start.** A function can only write to
  `/tmp`, and that directory does not survive a cold start, so `DATABASE_URL` defaults to
  `/tmp/opengtm.db` on Vercel. Without anything else, every cold start begins with an empty
  database. To keep the data, install the Turso CLI, create a hosted libSQL database and set
  two variables in the Vercel project environment:
  ```bash
  # macOS
  brew install tursodatabase/tap/turso
  # or Linux and WSL
  curl -sSfL https://get.tur.so/install.sh | bash

  turso auth login                    # opens the browser once
  turso db create opengtm
  turso db tokens create opengtm      # use this token as DATABASE_AUTH_TOKEN
  turso db show opengtm               # prints the address of the database
  ```
  ```bash
  DATABASE_SYNC_URL=libsql://opengtm.turso.io
  DATABASE_AUTH_TOKEN=<token>
  ```
  A new deployment is needed after the variables are set: the environment of a deployment that is
  already running does not change.
  The backend then stores a snapshot of the database in that hosted database after every write and
  puts it back when the function starts, so the data is there on the next cold start. The upload is
  awaited before a write is reported as done, and a hosted store that cannot be reached never stops
  the deployment: it starts empty and tries again on the next write.
  The snapshot is packed before it is stored, because a database file is mostly empty pages and the
  size of the payload is the size of the wait of every cold start. A snapshot that was stored before
  packing was introduced is still read as it is.
  A cold start only reads the store; it never writes to it. If the store cannot be reached within
  eight seconds, the deployment starts empty and **never uploads**: an instance that holds an empty
  database would otherwise replace the workspace that is still stored. The stored workspace is kept,
  and the next cold start reads it again.
  `GET /api/health` reports `persistence.enabled`, `persistence.lastStoredAt`,
  `persistence.restore` (`restored`, `none`, `ignored`, `timeout` or `failed`),
  `persistence.restoreTimings` (how long every step of the restore took) and
  `persistence.uploadsAllowed`, so the state of the store is visible without reading the logs. It
  also reports `commit`, `module` and `boot`, which tell which code the function runs and where its
  start-up time went.
  Note that the snapshot is a copy of the whole database: two function instances writing at the same
  time keep the last upload, not both writes.
- **A variable that is saved but not seen.** A variable reaches a function when a new instance of it
  starts, so a warm instance keeps the environment it was started with. The backend reports what it
  actually received in `GET /api/health`: `persistence.url` and `persistence.token` are `absent`,
  `empty` or `present`. A variable whose value was never filled in is not injected at all, and a
  name that is off by a character is simply a different variable.
- **The background worker is off.** `WORKER_ENABLED` defaults to `false` on Vercel, because a
  function is not a long-lived process. Run work through the explicit endpoints
  (`POST /api/discovery/companies/run`, `POST /api/research/run`,
  `POST /api/research/:contactId/run`) or add a Vercel cron later.
- **Migrations travel with the bundle.** The SQL files live in `backend/database/migrations/`,
  inside the service root, and the service includes them with
  `"functions": { "**": { "includeFiles": "database/migrations/**" } }`. The backend build also
  verifies that the migrations, the entrypoint and the compiled application are present, so a
  broken bundle fails the build with a message instead of failing every request at runtime.
- **Native modules.** `better-sqlite3` is compiled by the Node builder of Vercel. Verify it on the
  first deployment - the local `npm run smoke` only proves the local build.

Test the whole topology locally with the Vercel CLI, which injects the binding the same way:

```bash
npx vercel dev
```

Secrets stay in the project environment variables (MiniMax, Apify, Apollo, ...). Nothing secret is
committed, and `BACKEND_URL` is the only variable the platform sets for you.
## First run

1. Open <http://localhost:3000> and go to **ICP profiles**.
2. Create a profile, for example: industry *B2B SaaS*, country *United States*, employees 20-200,
   target roles *Founder, CEO, VP of Sales*, excluded industries *marketing agency, consulting*.
3. Press **Discover (background)** to queue a discovery job, or **Discover now** to run it inline.
4. Open a company to see the enrichment inspector, detected technologies and the evidence behind
   every field. Use **Find decision-makers** to find people, then score them against the ICP.

## First Part 2 run

1. Go to **Product profiles** and create the product you sell: name, target customer, use cases,
   problems solved, key benefits, differentiators, features, case studies, value proposition, CTA,
   brand voice and email tone. The email writer needs this - without a profile there is nothing to
   position the product with.
2. Go to **Research**. Every qualified contact is listed with its research state. Press **Research**
   on a contact to run the agent.
3. Open a research report to see the sources, the detected buying signals and their scores. A
   signal is always an **interpretation of public evidence**, never a confirmed problem.
4. Go to **Outreach**. A draft appears with its quality score, the ten individual checks and the
   sources it cites. Edit, regenerate, approve or reject it.
5. Approved drafts can be exported as CSV from **Outreach -> Export CSV**.

Sending is not implemented. The system stops at the approval step on purpose.

## Verify the installation

```bash
npm test -w backend                        # 115 unit and integration tests
npm run demo -w backend -- --count 6       # Part 1 pipeline against live public sources
npm run demo:part2 -w backend -- --domain customer.io   # Part 2 chain against a live site
npm run build                              # type-checks and builds the backend and the frontend
```

The Part 2 demo works against any domain. If the company is not in the database yet it is added
and enriched with the Part 1 pipeline first, so no preparation is needed.

## Useful commands

| Command | Purpose |
|---|---|
| `npm run db:migrate` | Apply pending SQL migrations |
| `npm run db:reset -w backend` | Drop and recreate every table |
| `npm run seed -w backend` | Create the example ICP profile |
| `npm test -w backend` | Vitest suite |
| `npm run demo -w backend` | End-to-end Part 1 pipeline with live data |
| `npm run demo:part2 -w backend` | Part 2 research, signals and outreach for one company |
| `npm run smoke -w backend` | Start the API and exercise every endpoint |
| `npm run typecheck` | TypeScript check for both workspaces |

## Troubleshooting

**`npm install` fails while building `better-sqlite3`**

The driver has no prebuilt binary for the Node version in use and falls back to
compiling from source, which fails against the V8 headers of recent Node
releases. The fix is Node 22 or newer:

```bash
nvm install 22 && nvm use 22
rm -rf node_modules package-lock.json && npm install
```

Node 22, 24 and 26 are all supported. `npm i -f` does not help here: the
problem is the missing prebuilt binary, not a permissions or script issue.

**`npm run dev:api` exits immediately**

Check `backend/.env` and run `npm run db:migrate` first - the database file
is created by the migration, not by the server.

## Dependency audit

`npm audit` reports findings in the dependency tree. They have been reviewed and the
relevant ones are handled. **Do not run `npm audit fix --force`**: every fix it offers is a
semver major jump (Next 15 to 16, zod 3 to 4, drizzle-orm 0.38 to 0.45, vitest 2 to 5,
wappalyzer 6 to 7) and would break a build that is currently verified.

| Finding | Severity | Does it apply here? |
|---|---|---|
| `postcss` - arbitrary file read through `sourceMappingURL`, XSS in `stringify` | high | **Fixed.** `postcss` is pinned to `^8.5.34` with an npm `override`, which also clears the `next` advisory it caused. The override applies on a fresh install |
| `drizzle-orm` - SQL injection through unescaped identifiers | high | No. The advisory needs identifiers built from user input. Every query goes through the parameterised query builder and the code contains no `sql.raw()` |
| `zod` - memory exhaustion on oversized collections | high | No. zod only parses the environment at start-up; no request body is validated with it |
| `wappalyzer` and its dependencies `puppeteer`, `extract-zip`, `tar-fs`, `ws` | high | No. Only the static technology database is used. The browser and archive handling paths are never called |
| `vitest`, `tinypool`, `vite` | critical | No. These affect the Vitest UI server and its worker options. The suite runs with `vitest run` and no UI server |

The findings that remain come from development dependencies and are not reachable the way
the advisories describe.

**npm warns that install scripts were not run**

Recent npm versions ask before running a package's install script. For this project the
warning is harmless: `esbuild` and `puppeteer` obtain their binaries from optional
platform packages. The build and the complete test suite pass with every install script
disabled, which was verified with `npm ci --ignore-scripts`.

## Resetting

```bash
npm run db:reset -w backend
```

This drops and recreates all tables. Delete `backend/data/opengtm.db` to start from an empty file.
