# API and integrations

## Provider matrix

| Provider | Key | Cost | Used for | If the key is missing |
|---|---|---|---|---|
| Wikipedia MediaWiki API | none | free | company discovery, infobox data (industry, employees, website), key people | discovery falls back to Wikidata and search |
| Wikidata MediaWiki API | none | free | company discovery by country and industry | that provider is skipped |
| Company websites | none | free | descriptions, careers page, team pages, emails, phones, technology detection | fields stay `null` |
| Wappalyzer (local database) | none | free | technology detection with categories | signature rules still detect the common tools |
| Node.js DNS | none | free | domain, MX and mailbox-level checks | - |
| MiniMax LLM | `MINIMAX_API_KEY` | existing subscription | qualitative ICP analysis, reasoning, missing fields | deterministic scoring only, records `ai_status` |
| Apollo | `APOLLO_API_KEY` | free tier | company and people search | provider skipped, other sources continue |
| Hunter | `HUNTER_API_KEY` | 25 verifications/month | published mailbox search and verification | DNS/MX checks still run |
| Tavily / Exa | `TAVILY_API_KEY` / `EXA_API_KEY` | free tier | Part 2 research | not used in Part 1 |
| Firecrawl | `FIRECRAWL_API_KEY` | free credits | Part 2 extraction | not used in Part 1 |
| OpenCorporates | `OPENCORPORATES_API_KEY` | optional | registry lookups | not used in Part 1 |
| Apify - Google Maps Actor | `APIFY_TOKEN` | $0.70 per 1,000 places | company discovery from local business listings | provider skipped |
| Apify - LinkedIn Actor | `APIFY_TOKEN` + `APIFY_LINKEDIN_ENABLED` | $2.80 per 1,000 profiles | company pages and decision-maker profiles | provider skipped |

## Apify (optional, pay per event)

Two Apify Actors are integrated as **optional providers**. They are never part of the default
discovery chain, they are never started without an explicit request, and they are never paid for
from a paid plan: only the free account credit may be used.

| Provider id | Actor | What it returns | Price | Billed unit |
|---|---|---|---|---|
| `google_maps_apify` | `vortex_data/google-maps` | local businesses: name, category, address, phone, website, rating | from $0.70 per 1,000 places | place |
| `linkedin_apify` | `bebity/linkedin-premium-actor` | company pages and member profiles: headline, current role, location, public contact info | from $2.80 per 1,000 profiles | profile |

The published prices are the pay-per-event base prices. Two add-ons of the Maps Actor
(`extractContactsFromWebsite`, `extractPlaceDetails`) and the extra LinkedIn profile sections are
billed as separate events, so they are priced with a conservative multiplier
(`APIFY_MAPS_CONTACT_MULTIPLIER`, `APIFY_MAPS_DETAILS_MULTIPLIER`,
`APIFY_LINKEDIN_SECTION_MULTIPLIER`) instead of pretending they are free. The add-ons are off by
default.

### How a run is paid for

1. **Estimate.** The adapter computes the number of billable units and the price from the
   configured unit prices. `POST /api/apify/estimate` returns the same estimate without running
   anything.
2. **Reserve.** The estimate is written to the `apify_runs` ledger as a reservation. Runs that are
   in flight keep their reservation, so a crashed process can never spend the same budget twice.
3. **Check.** If the estimate does not fit into the remaining budget, the run is **not started**
   and a `BudgetExceededError` is raised. The remaining budget is
   `APIFY_BUDGET_USD - spent - reserved`.
4. **Enforce.** The same ceiling is sent to Apify as `maxTotalChargeUsd`, so the platform stops the
   run itself when the ceiling is reached.
5. **Settle.** After the run finishes, the charge reported by Apify is written back. A run that
   fails without reporting a charge is charged with its estimate - the ledger fails closed.

`APIFY_BUDGET_USD` (default 5.00) is the hard ceiling for the whole deployment. The account's own
credit is read from `GET /v2/users/me/usage/monthly` and `GET /v2/users/me/limits` and shown in
the dashboard; when the account does not report it the value stays empty instead of being guessed.

### Opt-in rules

- Google Maps: request it explicitly per discovery run (`providers: ["google_maps_apify"]`).
- LinkedIn: request it explicitly **and** set `APIFY_LINKEDIN_ENABLED=true`. It is never enabled
  by a request alone.
- Every value that comes from either Actor keeps its own source id in the field evidence trail
  (`google_maps_apify`, `linkedin_apify`), so the provenance of a field is always visible. The two
  sources also carry their own authority in the confidence score (65 and 70, see
  [architecture.md](architecture.md)).
- LinkedIn data is personal data. The Actor only returns what a member published themselves, the
  data is stored with a clear source label and it should be handled under the rules that apply to
  the operating country (GDPR and similar).

### ICP mapping

| ICP field | Google Maps Actor | LinkedIn Actor |
|---|---|---|
| `keywords`, `industry`, `subIndustry` | `searchStringsArray` (place kinds, location suffixes are stripped) | `keywords` (search terms) |
| `city`, `state`, `country` | `locationQueries` ("City, State, Country") | `location` (people search only) |
| `targetJobTitles` | - | `keywords` for a people search |
| company | - | `company` (LinkedIn URL, slug or name) |
| requested count | `maxCrawledPlacesPerSearch` | `limit` |

The Maps Actor multiplies search terms, locations and places per search, so the places per search
are reduced until the total fits into `APIFY_MAX_PLACES_PER_RUN` (default 50). The LinkedIn Actor
is capped by `APIFY_MAX_PROFILES_PER_RUN` (default 20).

### Known limitation

A live run needs a real `APIFY_TOKEN`. Without one the adapters are skipped and the system keeps
working with the free providers. The adapters are covered by unit tests against recorded Actor
output fixtures and against a local fake of the Apify REST API
(`backend/tests/apify-adapters.test.ts`, `backend/tests/apify-budget.test.ts`,
`backend/tests/apify-client.test.ts`).

## Rules applied to every integration

- **robots.txt is fetched and honoured** before a page request. `RESPECT_ROBOTS_TXT=false` disables this.
- **Descriptive User-Agent**: Wikimedia requires a contact-bearing agent, so the default is
  `OpenGTM/0.1 (+https://github.com/opengtm)`. Set `HTTP_USER_AGENT` to include your contact details.
- **The Wikidata SPARQL endpoint is not used**: `query.wikidata.org/robots.txt` disallows `/sparql`,
  so Wikidata is queried through the documented MediaWiki API instead.
- **Timeouts**: 15s default (`HTTP_TIMEOUT_MS`), 25-45s for heavier API calls.
- **Retries**: exponential backoff with jitter on 429, 408 and 5xx responses; `Retry-After` is honoured.
- **Rate limiting**: a minimum delay per host (`CRAWL_DELAY_MS`, default 1200ms).
- **Caching**: GET responses are cached in `http_cache` (12-24h TTL) so a field is never fetched twice.
- **Usage tracking**: every call is recorded in `provider_usage` with latency, cache flag and failures.

## Email verification ladder

Discovery and verification are deliberately separate.

| Step | Result |
|---|---|
| 1. Published address found on the company website | `found_publicly` |
| 2. Provider search (Hunter) | `found_publicly` with provider source |
| 3. Pattern inference from name + domain | `predicted` (never presented as verified) |

Verification checks, stored per address in `email_records`:

- Syntax validation (`syntax_status`)
- Domain resolution (`domain_status`)
- MX lookup (`mx_status`)
- Disposable provider list (`disposable_status`)
- Role-based address detection (`role_based_status`)
- Optional mailbox-level verification (`mailbox_verification_status`, Hunter only)

**A valid MX record proves the domain accepts mail, not that a mailbox exists.** A lead is therefore
never marked fully verified because of MX alone, and SMTP probing is not treated as definitive.

## Phone enrichment

Published numbers are read from contact pages and team pages. Each number records its type
(`company_main`, `person_direct`, `toll_free`, `unknown`), the source URL and the last check date.
A company main line is never presented as a person's direct number, and no number is invented.

## REST API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/providers/status` | which integrations are configured |
| GET/POST | `/api/icps` | list and create ICP profiles |
| GET/PATCH/DELETE | `/api/icps/:id` | read, update, delete a profile |
| POST | `/api/discovery/companies` | queue a discovery job |
| POST | `/api/discovery/companies/run` | run discovery synchronously |
| POST | `/api/discovery/people` | decision-maker discovery for one company |
| POST | `/api/enrichment/companies/:id` | enrich one company |
| POST | `/api/enrichment/contacts/:id` | enrich one contact |
| POST | `/api/verification/email` | re-verify an address |
| POST | `/api/qualification/contacts/:id` | score a contact against an ICP |
| GET | `/api/companies` | list with filters (country, industry, size, ICP, status, search) |
| GET | `/api/companies/:id` | company, technologies, evidence, contacts, qualification |
| PATCH | `/api/companies/:id` | manual correction (stored as an authoritative source) |
| GET | `/api/contacts` | list with filters (ICP, title, email status, score, category) |
| GET | `/api/contacts/:id` | contact, emails, phones, evidence, qualification |
| PATCH | `/api/contacts/:id` | manual correction |
| GET | `/api/qualification` (via `/api/contacts`) | filtered qualification results |
| DELETE | `/api/contacts/:id` | delete a contact and its dependent records |
| GET | `/api/dashboard/overview` | dashboard metrics |
| GET | `/api/export/*.csv` | CSV exports |
| POST/GET/DELETE | `/api/suppression` | opt-out list |
| GET | `/api/settings` | weights, thresholds, crawl policy, provider status |
| GET | `/api/apify/status` | Apify actors, budget, remaining credit, per-run limits |
| GET | `/api/apify/runs` | local Apify run ledger with estimated and charged cost |
| POST | `/api/apify/estimate` | cost estimate for a provider, without running anything |

## Environment variables

See `backend/.env.example` for the complete list with defaults.
