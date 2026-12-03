# Loom script: perform one research run (recruiter demo)

A six minute screen recording of **one** research run in OpenGTM, for a
recruiter who is hiring for a GTM engineer role.

Every number in this script was produced by the system on real public data and
can be reproduced with the commands in the last section. Nothing here is a
mock-up.

## What the viewer is meant to take away

Not "look at this dashboard". The takeaway is:

1. A GTM engineer who can build the system, not just describe it.
2. The system is honest: every claim carries a URL, and no signal is invented.

So the recording is about **one run, from click to evidence**, and the closing
line is about the person, not the product.

---

## Before you record

```bash
# 1. the demo state (ICP, product, two accounts, real people)
npm run demo:loom -w backend

# 2. the two servers
npm run dev:api    # http://127.0.0.1:4000
npm run dev:web    # http://127.0.0.1:3000
```

`demo:loom` prints the qualified leads it found. Note the contact id of the one
you will research; the demo uses John Schoenstein, Chief Revenue Officer at
Customer.io.

Use a clean browser profile, a 1440x900 window, hide the bookmarks bar. Run the
demo once before you record so the pages are already populated.

**Two optional keys change what is on screen:**

| Key | Without it | With it |
|---|---|---|
| `MINIMAX_API_KEY` | analysis column says `no_model`, no company summary | the summary and the signal interpretation are written |
| `AGENT_REACH_*` (worker + tunnel) | 23 sources, all from the company website | 25 sources, 2 of them from LinkedIn without a login |

Neither is required. Record what you actually have.

**No API key is required.** The demo state was built with the free providers
only: the company website, Wikipedia and Wikidata. A paid provider that was
called without a valid key answered 401 and the demo carried on without it.

---

## The recording: seven scenes

### 1. Hook (0:00)

Screen: the Research page, empty.

> "This is OpenGTM. It finds the accounts that are about to need outbound, and
> it writes the first email from their own public news. I'm going to run one
> research, live, and I'll show you every source it used."

Do not list features. One sentence, then move.

### 2. The account (0:25)

Screen: **Contacts** (http://127.0.0.1:3000/contacts). Find John Schoenstein,
Chief Revenue Officer at Customer.io. Open him.

> "Customer.io, a customer engagement platform. The system already checked him
> against the ICP: software, United States, 20 to 500 people, and the buyer is
> the person who owns the revenue number. He's qualified."

If you want the score on screen, open **Qualification** first and show the
reasoning lines: industry match, company size match, geography match. Each one
names where the fact came from.

Then open the contact's enrichment and show two fields:

| field | value | how it was found | confidence |
|---|---|---|---|
| name | John Schoenstein | `company_website`, https://customer.io/about | 98, verified |
| title | Chief Revenue Officer | `company_website`, https://customer.io/about | 98, verified |
| email | john.schoenstein@customer.io | pattern inference | 30, **predicted** |

> "His name and title were read off the company's own About page. The email
> address is a pattern guess and the system says so: predicted, confidence 30,
> mailbox never checked. It does not pass that off as verified."

That one screen is the whole point of the system. It is the difference between
a pipeline a recruiter can trust and one they have to check every line of.

### 3. The run (0:50)

Screen: **Research**, row "John Schoenstein". Click **Run research**.

The button reads "Researching..." while it runs. Say nothing for those seconds.
The pause is the point: it is doing real network work against real sites.

> "It is hitting the company's own site, its blog, its press page, its careers
> page and the job board behind it. And Agent Reach, which reads LinkedIn
> without a login."

### 4. The evidence (1:30)

Screen: the report page for that contact
(http://127.0.0.1:3000/research/<contactId>).

Point at the sources list. **25 sources**, each with a URL. Two of them come
from Agent Reach over the public route and are labelled `agent_reach_public`:

    [job][agent_reach_public] Customer.io hiring Senior Product Manager in United States | LinkedIn
        https://www.linkedin.com/jobs/view/senior-product-manager-at-customer-io-4445563023
    [job][agent_reach_public] Customer.io hiring Outbound Business Development Representative in United States
        https://www.linkedin.com/jobs/view/outbound-business-development-representative-at-customer-io-4438746799

The other 23 come from `company_website`: 22 job postings from the Greenhouse
board plus the careers page itself.

> "No login, no session, no cookie. Those two came from public LinkedIn pages,
> and the system labels them differently so you always know which evidence was
> behind an account and which was not."

### 5. The signal (2:40)

Screen: the **Buying signals** card on the same page.

One signal: `hiring_expansion` - **"Hiring 6 revenue-facing roles"**.

The evidence names every role:

> Senior Customer Success Manager, Strategic;
> Mid-Market Account Executive, Americas;
> Sr Sales Manager, Mid-Market - UK & Ireland (Remote);
> Mid-Market Account Executive, UK & Ireland;
> Associate Account Executive, UK & Ireland;
> Customer.io hiring Outbound Business Development Representative in United States | LinkedIn

The sixth one is the LinkedIn posting, and its title is carried over exactly as
the page gives it. The system does not tidy the evidence it found.

The source URL is the job posting:
https://job-boards.greenhouse.io/customerio/jobs/8384953

The four scores: **relevance 65, recency 25, evidence 65, confidence 55**
(priority 53).

> "It did not guess a pain point. It found six open revenue roles and cited the
> posting. Notice the scores are not inflated - recency is 25, because these
> postings carry no date in the page text. A system that inflated its own
> confidence would be worth nothing to you."

That last sentence is the strongest thing in the recording. Say it slowly.

### 6. The human (3:40)

Screen: **Outreach** for the same contact. Click **Generate draft**, then open
it.

- The subject names the signal: *Expanding the revenue team at Customer.io*.
- The body quotes the open positions and links the posting.
- The personalisation angle sits on the signal card as a reading, not a fact:
  *"The company may be expanding its revenue organisation and need supporting
  processes, systems or prospecting infrastructure."*
- **Quality control 100/100**, ten checks, all passing: evidence backed
  personalisation, sourcing, research age, product relevance, no unsupported
  statistics, not generic, length, clear call to action, contact eligible,
  contact not opted out.
- The panel says: *Approving marks the draft as ready. Sending is a separate,
  manual step and is not part of this application.*

Without a MiniMax key the writing is the deterministic composer, so the body
reads *"Hi John, I was reading Senior Customer Success Manager, Strategic and
noticed: ..."*. Say that out loud. A recruiter will believe the rest of the
recording more once you have shown them the rough edge.

> "A human approves every message. The system never sends."

### 7. The close (4:45)

Back to the Research page.

> "That's one run: 25 sources, one signal, every claim with a URL, and a person
> approving the message. I built this end to end - the research chain, the
> signal engine, the browser bridge, the cold-start persistence on Vercel. If
> you're hiring a GTM engineer who can build the thing and not just talk about
> it, this is what I do."

Do not end on "any questions". End on the offer.

---

## Perform it yourself

The exact commands behind the recording, if a recruiter asks.

```bash
cd /workspace/opengtm
npm run demo:loom -w backend      # ICP, product, accounts, people, qualification
npm run dev:api                   # API on :4000
npm run dev:web                   # dashboard on :3000
```

Run one research from the dashboard, or from the terminal:

```bash
# John Schoenstein, CRO at Customer.io
curl -s -X POST http://127.0.0.1:4000/api/research/con_98e5951691d74a7e88a563cb/run \
  -H 'content-type: application/json' -d '{}' | python3 -m json.tool

# what it found
curl -s http://127.0.0.1:4000/api/research/con_98e5951691d74a7e88a563cb | python3 -m json.tool
```

With the Agent Reach worker running (no LinkedIn login needed):

```bash
node backend/scripts/agent-reach-worker.mjs
export AGENT_REACH_ENABLED=true
export AGENT_REACH_URL=http://127.0.0.1:8787
export AGENT_REACH_TOKEN=<the token the worker printed>
export AGENT_REACH_CHANNELS=linkedin
```

## The measured run behind this script

Produced on real public data, no LinkedIn login:

| | |
|---|---|
| contact | John Schoenstein, Chief Revenue Officer, Customer.io |
| providers used | `company_website`, `agent_reach` |
| sources | 25 - 23 from the company website, 2 from LinkedIn over the public route |
| signals | 1 - `hiring_expansion`, "Hiring 6 revenue-facing roles" |
| signal source | https://job-boards.greenhouse.io/customerio/jobs/8384953 |
| scores | relevance 65, recency 25, evidence 65, confidence 55, priority 53 |
| analysis | `no_model` without a MiniMax key; the deterministic interpretation is written either way |
| draft | subject *Expanding the revenue team at Customer.io*, quality control 100/100 with ten checks passing, approved by a human |
| contact facts | name and title observed on https://customer.io/about (confidence 98), email predicted from a pattern (confidence 30, never verified) |

## What to do if something is not on screen

| Symptom | Cause | Fix |
|---|---|---|
| "Every qualified lead has been researched" | the demo ran twice | `npm run db:reset -w backend` then `npm run demo:loom -w backend` |
| Analysis column says `no_model` | no `MINIMAX_API_KEY` | add it to `backend/.env`, or say it out loud as a deliberate choice |
| No `agent_reach_public` sources | the worker is not running | start the worker and set the four `AGENT_REACH_*` variables |
| Run button stays on "Researching..." | a provider is slow | wait it out; the company website fetches every page |
