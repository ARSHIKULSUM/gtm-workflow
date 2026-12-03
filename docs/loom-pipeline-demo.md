# Loom script: scrape leads, enrich, then the rest (dashboard)

The whole pipeline in the dashboard, in the order a user clicks it. Every
number below was measured on a real run against public sources.

The story of the video is one sentence: **from "who should I sell to" to
"a human approved email", with every step showing its own sources.**

## Before you record

```bash
npm run db:reset -w backend      # a cold workspace
npm run db:migrate -w backend
npm run dev:api                   # API on :4000
npm run dev:web                   # dashboard on :3000
```

Open http://127.0.0.1:3000. Clean browser profile, 1440x900 window, no bookmarks
bar. Run the whole path once before you record so the pages are populated.

Optional, and both are off by default:

- **A MiniMax key** (`MINIMAX_API_KEY` in `backend/.env`) turns the analysis
  column from `no_model` into a written company summary.
- **The Agent Reach worker** adds two LinkedIn job postings per run, read over
  the public route with no login. Start it and set `AGENT_REACH_ENABLED`,
  `AGENT_REACH_URL`, `AGENT_REACH_TOKEN`, `AGENT_REACH_CHANNELS=linkedin`.

---

## Stage 1 - the ICP (who you sell to)

Screen: **ICP profiles** (/icps).

The card holds the criteria: industry `software`, country `United States`,
employees `20 - 500`, buyer titles (VP of Sales, Chief Revenue Officer, CRO,
Head of Growth, Head of RevOps, VP of Marketing, CEO, Founder, Co-Founder,
President), departments (sales, revenue, growth, operations), and the exclusions
(consulting, marketing agency, advertising agency).

> "This is the whole definition of who we sell to. The system does not decide
> what a good account is - it reads it from here."

## Stage 2 - scrape leads

On the same card, click **Discover now** (or **Discover (background)** to queue
it as a job). Then go to **Companies** (/companies).

What you will see, measured:

```
providers: wikidata, wikipedia     raw 16     created 8     matched 0     skipped 6     cost $0
duration: 3.2 seconds
```

Eight real accounts, each with a line saying where it came from:

| company | domain | via |
|---|---|---|
| Lotus Software | ibm.com | wikidata |
| NeXT | web.archive.org | wikidata |
| Avalanche Software | avalanchesoftware.com | wikidata |
| BMC Software | bmc.com | wikidata |
| 4INFO Inc. | 4info.com | wikipedia |
| ABBYY | abbyy.com | wikipedia |
| Accela | accela.com | wikipedia |
| ArrayFire | arrayfire.com | wikipedia |

> "Three seconds, no key, no spend. It reads structured public sources and
> keeps the source on every row, so you always know where an account came
> from."

Two things worth saying out loud, because they are true and a recruiter will
ask:

- The **paid** providers (Google Maps and LinkedIn through Apify) are opt-in.
  Click **Estimate cost** on the ICP card first; the system shows the units and
  the dollars before you spend anything.
- The employee band does **not** filter at this step. Lotus Software (270,000
  people) and BMC Software (6,000) are in the list, because their size was not
  known yet. The band bites later, at qualification.

## Stage 3 - enrich

Click a company (say **BMC Software**) -> its page (/companies/<id>). Click
**Enrichment**.

What fills in, measured:

| | before | after | source |
|---|---|---|---|
| employee count | unknown | 6000 | the company's own site |
| industry | software industry | software industry | wikidata |
| headquarters | unknown | Houston | the company's own site |
| enrichment status | discovered | partially_enriched | |

Every field keeps its own source URL. Click a field to see where it came from.

> "Discovery told me the company exists. Enrichment tells me whether it is the
> company I sell to, and where the fact came from."

## Stage 4 - find the people

Still on the company page, click **People discovery**. Then **Contacts**
(/contacts).

Measured on the same run: of the eight accounts, one returned people:

```
BMC Software: 4 contacts
  Ayman Sayed        Chief Executive Officer
  Blair Christie     Independent Director
  Leah Sweet         Independent Director
  Lewis Steverson    Independent Director
```

Say the honest part: the other seven returned nobody, because the free
providers only know people that a public page names.

> "Four people out of eight accounts. Where a source names them, the system
> finds them; where it does not, it finds nothing rather than inventing a
> contact."

Also show the email label on a contact: `ayman.sayed@bmc.com` is **predicted**
from a pattern, confidence 30, mailbox never checked. The name and the title
are observed, the email is a guess, and the system says which is which.

## Stage 5 - qualify

Open a contact (/contacts/<id>), pick the ICP in the dropdown, click
**Qualification**. The **Qualification** page (/qualification) lists everyone
with their score.

Measured on the run:

```
57 / 100   not_qualified   Ayman Sayed        Chief Executive Officer
57 / 100   not_qualified   Blair Christie     Independent Director
```

The reasoning lines say why: BMC Software has 6,000 people, outside the 20-500
band, and the people found are directors, not the buyer.

> "The score is 57 and the category is not qualified. A 6,000 person company
> is not my ICP, and a board director is not the buyer. The system would rather
> return nothing than pretend."

This is the step that makes the rest trustworthy: the lead list is filtered
before any research is spent on it.

## Stage 6 - research

Go to **Research** (/research). Find the contact and click **Run research**.
Then open the report (/research/<contactId>).

Measured:

```
providers: company_website      sources: 25      signals: 1      analysis: no_model
```

The sources are the company's own site, its blog, its press page, its careers
page and the job board behind it - 25 rows, every one with a URL. With the
Agent Reach worker running, two more appear and are labelled
`agent_reach_public`, because they were read from public LinkedIn pages with no
login.

The signal:

```
hiring_expansion - "Hiring 4 revenue-facing roles"
source: https://jobs.bmc.com/Careers/SearchJobs/?1273=2076637&1273_format=1340
scores: relevance 65, recency 25, evidence 65, confidence 55, priority 53
```

> "It did not guess a pain point. It found open revenue roles and cited the
> page. And look at the scores - recency is 25, because these postings carry no
> date. A system that inflated its own confidence would be worth nothing to
> you."

## Stage 7 - the draft and the human

On the report page click **Generate draft**. Then **Outreach** (/outreach), open
the draft.

Measured:

```
subject:  Expanding the revenue team at BMC Software
quality:  100 / 100 - ten checks, all passing
```

The checks: evidence backed personalisation, sourcing, research age, product
relevance, no unsupported statistics, not generic, length, clear call to
action, contact eligible, contact not opted out.

Click **Approve**. The panel reads: *Approving marks the draft as ready.
Sending is a separate, manual step and is not part of this application.*

> "A human approves every message. The system never sends."

## Stage 8 - the pipeline itself

Show **Jobs** (/jobs) once. Every stage above can run in the background, with
status, attempts and a **Retry** button on a failure.

> "All of this runs in the background as jobs. Nothing is a click-through form
> that only works while I am looking at it."

## The close

> "One account, from a blank workspace to an approved email: 8 companies
> scraped for free, every field with a source, a lead scored 57 and rejected
> because it is the wrong size, and a hiring signal that cites its posting. I
> built the discovery, the enrichment, the scoring, the research chain, the
> browser bridge and the cold start persistence. If you are hiring a GTM
> engineer who can build the whole thing, this is what I do."

---

## If something is not on screen

| Symptom | Cause | Fix |
|---|---|---|
| Companies page says "Run a discovery job from the ICP profiles page" | no discovery run yet | ICP card -> **Discover now** |
| No people at a company | the free providers only know people a public page names | expected; show the account that does have people |
| Analysis says `no_model` | no MiniMax key | expected, and worth saying out loud |
| No `agent_reach_public` sources | the worker is not running | start the worker, set the four `AGENT_REACH_*` variables |
| A job stuck on failed | upstream hiccup | **Retry** on the Jobs page |
| A job title looks garbled | the title was read out of a table row | real behaviour; say so, or pick another contact |

## The measured run behind this script

Cold workspace, public sources only, no API key:

| stage | result |
|---|---|
| scrape leads | 16 raw results, 8 companies created, 6 skipped, providers `wikidata` + `wikipedia`, 3.2 s, $0 |
| enrich | employee count, industry and headquarters filled in; status `partially_enriched` |
| people | 4 contacts at 1 of the 8 accounts, 0 at the other 7 |
| qualify | 57 / 100, `not_qualified` (6,000 employees, and a board director) |
| research | 25 sources, 1 signal, confidence 55, priority 53 |
| draft | quality 100 / 100, ten checks passing, approved by a human |
