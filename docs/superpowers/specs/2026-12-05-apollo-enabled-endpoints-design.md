# Apollo on the endpoints a free key can reach

Date: 2026-12-05

## The problem

The Apollo integration called two endpoints that a scope-restricted key cannot
reach:

- `POST /api/v1/mixed_companies/search` answers 403 on a free plan.
- `POST /api/v1/mixed_people/search` does not exist in the free plan
  (`mixed_people/api_search` answers 403).

The code also read camelCase field names (`websiteUrl`, `shortDescription`,
`employeesCount`) while Apollo answers in snake_case (`website_url`,
`short_description`, `estimated_num_employees`). Even with a working endpoint
the integration would have stored nothing.

The result was that Apollo never contributed a company and never contributed a
field, while the ICP criteria for funding stage, revenue, company size and
business model stayed blind for all 328 companies.

## What the key can reach

Verified against the live API on 2026-12-05 with the free key:

| Endpoint | Result | What it gives |
| --- | --- | --- |
| `POST /api/v1/organizations/search` | 200 | companies, with id, domain, employees, revenue, keywords |
| `GET /api/v1/organizations/enrich?domain=` | 200 | description, employees, revenue, funding stage, technologies, id |
| `GET /api/v1/organizations/{id}/job_postings` | 200 | job titles and job urls |
| `POST /api/v1/news_articles/search` | 200 | company news (needs organization ids) |
| `GET /api/v1/mixed_people/organization_top_people` | 200, no people | nothing on a free plan |
| `POST /api/v1/mixed_companies/search` | 403 | not in the free plan |
| `POST /api/v1/mixed_people/api_search` | 403 | not in the free plan |

The rate limit is 50 calls per minute and 600 per day for every endpoint.
Enrichment costs one credit per company.

## The design

### One integration, three calls

`backend/src/integrations/apollo/apollo.ts` is rewritten around the endpoints
above:

- `searchCompaniesOnApollo` posts to `/organizations/search` with the
  employee range as the `"min,max"` string Apollo expects and the country as a
  location object. The answer is mapped from snake_case.
- `enrichCompanyOnApollo` reads `/organizations/enrich` by domain and returns
  the organization record.
- `getApolloJobPostings` reads the postings of one organization by id.

Every call waits 1250 ms before the next one to the same host, which keeps the
run under the 50 calls per minute that Apollo allows.

### The organization id is kept on the company

The postings and the people of a company are only reachable by the Apollo
organization id, so the id is stored on the company (`apollo_organization_id`,
migration 006). A company that Apollo was asked about is marked
(`apollo_checked_at`, migration 007), because every question costs a credit
and a company that Apollo does not know must not be asked again.

### The blind fields are filled

The Apollo provider (`modules/enrichment/providers.ts`) is no longer a search
that is filtered afterwards. It asks for the enrichment of the company by
domain and offers the answer to the waterfall: description, industry,
sub-industry, headquarters, country, state, city, employee count, revenue,
funding stage, LinkedIn url, website and technologies.

That is exactly the set of fields the criterion engine could not judge.

### The postings are a hiring signal

The job postings of a company are revenue-facing evidence with a url that a
reviewer can open. They are turned into a buying signal by
`modules/signals/hiring.ts`, which is shared with the job boards so there is
one implementation of a hiring signal.

### The stage is compared, not contained

Apollo writes "Series A" and a profile may store "series_a". The criterion
engine now compares the normalised stages, so both match, while "Pre-Seed"
still does not match "Seed".

### A route that runs the enrichment in batches

`POST /api/enrichment/companies/run` enriches the companies that Apollo has
not been asked about yet, with the active profile, and stops before the
function runs out of time. It reports what it did and what is left, so the
caller calls it again until nothing is left.

## What is not built

- Apollo does not give people on a free plan, so the website crawl stays the
  source of contacts.
- `api/v1/enrich/create` is an email validator, not an email finder, so it
  cannot fill the 484 contacts without an email.
- News articles are not read as a signal yet. The funding stage comes from the
  enrichment, which is enough to judge the criterion.
