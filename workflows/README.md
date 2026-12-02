# Workflows

Each JSON file describes a workflow that can be imported into **n8n Community Edition** (self-hosted)
using the `opengtm` node, or run directly by the built-in SQLite backed worker.

| File | Workflow | Native implementation |
|---|---|---|
| `lead-discovery/workflow-a.json` | Lead discovery | `backend/src/workers/workflows.ts` -> `workflowDiscovery` |
| `enrichment/workflow-b.json` | Multi-source enrichment | `workflowEnrichCompany` / `workflowEnrichContact` |
| `qualification/workflow-c.json` | ICP qualification | `workflowQualify` + `modules/qualification/qualification.ts` |
| `research/workflow-d.json` | AI research and buying signals | `workflowResearch` + `modules/research/agent.ts` |
| `personalization/workflow-e.json` | Personalised email and approval | `workflowPersonalization` + `modules/outreach/*` |

The native worker is the default: `npm run dev:api` starts it (`WORKER_ENABLED=true`). It polls
`workflow_jobs` every `WORKER_POLL_MS` milliseconds and processes up to `WORKER_CONCURRENCY` jobs.

The same workflow functions are reachable synchronously through the REST API, so the system never
depends on a paid workflow service.

## Chain

```
A discovery -> B enrichment -> C qualification -> D research -> E personalization -> human approval
```

Workflow C enqueues a research job for every contact it qualifies, and workflow D enqueues the
personalization job when its report is saved. A qualified lead is therefore researched and drafted
without any manual step, but the draft always stops at the approval dashboard: the system never
sends an email.
