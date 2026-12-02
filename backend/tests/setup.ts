// Keep tests isolated from any real database file.
process.env.DATABASE_URL = ':memory:';
process.env.LOG_LEVEL = 'silent';
process.env.WORKER_ENABLED = 'false';
// The optional Apify providers are exercised against a local fake API server,
// so a token has to be present. No real credential and no real spend is used.
process.env.APIFY_TOKEN = 'test-token';
process.env.APIFY_LINKEDIN_ENABLED = 'true';
