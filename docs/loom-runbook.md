# Loom runbook: the GTM service demo

This is the recording plan for a six minute walkthrough of OpenGTM. Every
number below was produced by the system on real public data and can be
reproduced with one command.

## Before you record

```bash
npm run db:migrate
npm run demo:loom -w backend     # builds the whole demo state on real sources
npm run dev:api                  # API on http://127.0.0.1:4000
npm run dev:web                  # dashboard on http://127.0.0.1:3000
node scripts/ui-screenshots.js   # optional: 15 screenshots in ./screenshots
```

Use a clean browser profile, a 1440x900 window and hide your bookmarks bar.
The demo takes about four minutes to build; run it once before you record so
the pages are already populated.

## The business that is being recorded

**Service:** a GTM and outbound service for B2B SaaS companies, aimed at the
moment they need it.

**Offer:** "I find the accounts that are about to need outbound and write the
first email from their own public news."

**Pricing to say out loud:** $1,500 for 25 signal qualified accounts and 25
personalised drafts. Ongoing: $3k-$5k setup plus $2k per month. Anchor on the
one-off: the deliverable of this recording is the proof for that price.

## The configuration in the system

**ICP profile** (`B2B SaaS - United States (20-500 employees)`)

| Field | Value |
|---|---|
| industry | `software` (sub industry `saas`) |
| country | `United States` |
| employees | 20 - 500 |
| buyer titles | VP of Sales, Chief Revenue Officer, CRO, Head of Growth, Head of Revenue Operations, VP of Marketing, CEO, Founder, Co-Founder, President |
| departments | sales, revenue, growth, operations |
| excluded | consulting, marketing agency, advertising agency |
| technologies | none on purpose: the stack detected on a website is not evidence of the tools inside a company, so it must not decide a fit |

**Product profile** (`Evidence-led outbound`)

| Field | Value |
|---|---|
| target customer | B2B SaaS companies, 20-500 employees, in the United States |
| problems solved | lists built from unreliable scraped data; generic outbound that gets ignored; no evidence behind why an account is on the list |
| key benefits | every account cites its own hiring or funding news; the contact email is labelled predicted or verified, never guessed silently; a human approves every message |
| differentiators | a source URL on every field and every claim; buying signals are hypotheses with evidence, not invented pain points; the system never sends on its own |
| value proposition | I find the accounts that are about to need outbound and write the first email from their own public news. |
| call to action | Worth 20 minutes to see what it would look like for your pipeline? |
| voice / tone | direct, specific, no hype / concise, one problem, low friction ask |

## The recording: seven scenes

### 1. Hook (0:00)

"I built a system that finds B2B SaaS companies right before they need
outbound. Two real accounts, everything on screen is from public sources."

Do not list features. The two accounts are the hook.

### 2. The offer (0:20)

Screen **Product**. Show the value proposition and the call to action.

"This is what I sell: the accounts that are about to need outbound, and the
first email written from their own news."

### 3. The ICP (0:50)

Screen **ICP profiles**. Point at the criteria and at the exclusions.

"These are the exact criteria. B2B SaaS in the US, 20 to 500 people, and the
buyer is the person who owns the revenue number."

### 4. A qualified lead (1:30)

Screen **Qualification**. Two bands are filled:

- **Qualified (80-100): 2** - Jeff Gallino (Founder and CEO, CallMiner) 89 and
  Ben Miele (Chief Revenue Officer, CallMiner) 90.
- Open the reasoning of Ben Miele and read one line: *Industry match: company
  industry: Software (20/20). Company size match: 267 employees is within
  20-500 (20/20). Geography match: company is based in United States (10/10).*

"267 employees, the software industry, United States, and their Chief Revenue
Officer. The system found every one of those facts and shows where each came
from."

### 5. The signal (2:30)

Screen **Research**, open the report of Colin Nederkoorn (Customer.io).

- **25 sources** retrieved from customer.io, its blog, its press page, its
  careers page and the Greenhouse job board - every one with a URL.
- One buying signal: `hiring_expansion` - **"Hiring 5 revenue-facing roles"**.
- The evidence names the roles: Senior Customer Success Manager, Strategic;
  Mid-Market Account Executive, Americas; Sr Sales Manager, Mid-Market - UK &
  Ireland (Remote); Mid-Market Account Executive, UK & Ireland; Associate
  Account Executive, UK & Ireland.
- The source is the job posting:
  https://job-boards.greenhouse.io/customerio/jobs/8384953
- The four scores: relevance 65, recency 25, evidence 65, confidence 55.

"It did not guess a pain point. It found five open revenue roles and cited the
posting."

### 6. The draft and the human (3:30)

Screen **Outreach**, open the draft.

- Subject: *Expanding the revenue team at Customer.io*
- The body quotes the open positions and links the posting.
- The personalisation angle is labelled as a reading, not a fact: *The company
  may be expanding its revenue organisation and need supporting processes,
  systems or prospecting infrastructure.*
- **Quality control 100/100** with all ten checks passing: evidence backed
  personalisation, sourcing, research age, product relevance, no unsupported
  statistics, not generic, length 95 words, clear call to action, contact
  eligible, contact not opted out.
- The panel says: *Approving marks the draft as ready. Sending is a separate,
  manual step and is not part of this application.*

"A human approves every message. The system never sends."

### 7. The close (4:45)

Back to the Outreach list, then to the screen.

"For 25 of these, $1,500. Here is the ICP and the first three drafts, free.
If you send one, I do the rest."

## The two honest details worth keeping

Both are stronger than a clean demo, because they are what a buyer asks about
first.

1. **The email is labelled `predicted`.** Colin Nederkoorn's address was
   inferred from his name and the company domain, not read from a page. The
   system says so on the contact and on the draft. Point at it: *it tells you
   when it is guessing.*
2. **Customer.io is `pending`, not `qualified`.** Its score is 64/100 and the
   band says *Pending (critical data missing)*, because the company does not
   publish its employee count or its country. The research on that account was
   started by hand. Say it: *when the company does not publish something, the
   system refuses to assume it. CallMiner publishes enough, so it is green.*

The draft was written by the deterministic composer (`generator:
deterministic`, `ai_status: no_model`) because no `MINIMAX_API_KEY` was configured.
The dashboard labels that as well. With a key the same flow writes the email
with the model and keeps the same rules.

## If you sell a software product instead of a service

Keep scenes 2 to 6 exactly as they are: they prove that the product finds the
buyer at the moment of need. Replace the last scene with your own pricing
page. The demo is the differentiation either way.
