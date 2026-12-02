# Setup

## Requirements

- Node.js 20 or newer (developed on 22.19)
- npm 10 or newer
- No database server, no Docker, no paid accounts

## Install

```bash
cd opengtm
npm install
npm run db:migrate
```

`npm install` covers both workspaces (`backend`, `frontend`). The SQLite file is created at
`backend/data/opengtm.db`.

## Configure

```bash
cp backend/.env.example backend/.env
```

Every variable is optional. Without any key the system still discovers companies from Wikipedia
and Wikidata, crawls their public websites, detects technologies, verifies email domains with DNS
and MX, and scores leads deterministically.

Add keys only for the providers you actually want to use:

```bash
MINIMAX_API_KEY=...      # qualitative ICP analysis
APOLLO_API_KEY=...       # Apollo people and company search
HUNTER_API_KEY=...       # published mailbox discovery and verification
APIFY_TOKEN=...          # optional Apify Actors (see below)
```

Never commit `backend/.env`. It is git-ignored and is read only by the backend process.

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

## Run

```bash
npm run dev:api   # http://localhost:4000  - REST API + background worker
npm run dev:web   # http://localhost:3000  - dashboard
```

The dashboard proxies `/api/*` to the backend through Next.js rewrites, so no CORS configuration
is required. Set `API_PROXY_TARGET` if the backend runs elsewhere.

## First run

1. Open <http://localhost:3000> and go to **ICP profiles**.
2. Create a profile, for example: industry *B2B SaaS*, country *United States*, employees 20-200,
   target roles *Founder, CEO, VP of Sales*, excluded industries *marketing agency, consulting*.
3. Press **Discover (background)** to queue a discovery job, or **Discover now** to run it inline.
4. Open a company to see the enrichment inspector, detected technologies and the evidence behind
   every field. Use **Find decision-makers** to find people, then score them against the ICP.

## Verify the installation

```bash
npm test -w backend      # 76 unit and integration tests
npm run demo -w backend -- --count 6   # full pipeline against live public sources
npm run build            # type-checks and builds the backend and the frontend
```

## Useful commands

| Command | Purpose |
|---|---|
| `npm run db:migrate` | Apply pending SQL migrations |
| `npm run db:reset -w backend` | Drop and recreate every table |
| `npm run seed -w backend` | Create the example ICP profile |
| `npm test -w backend` | Vitest suite |
| `npm run demo -w backend` | End-to-end pipeline with live data |
| `npm run typecheck` | TypeScript check for both workspaces |

## Resetting

```bash
npm run db:reset -w backend
```

This drops and recreates all tables. Delete `backend/data/opengtm.db` to start from an empty file.
