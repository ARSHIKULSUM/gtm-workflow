# Apify test fixtures

These files mirror the **output schemas published in the official Actor
documentation** for:

- `vortex_data/google-maps` (Google Maps Scraper)
- `bebity/linkedin-premium-actor` (LinkedIn Companies & Profiles Bulk Scraper)

They exist so the adapters can be unit tested without an Apify account, without
network access and without spending credit.

They are **shape fixtures, not lead data**. They are only ever read by the
tests in `backend/tests/apify-*.test.ts`; they are never seeded into the
product database and never reach the UI.
