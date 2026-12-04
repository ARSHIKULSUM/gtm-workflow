import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';

// The store is a server that never answers, so the read has to run into its
// deadline. The deadline is set here, before the module reads it.
process.env.DATABASE_SYNC_URL = 'http://127.0.0.1:45999/store';
process.env.RESTORE_TIMEOUT_MS = '1500';

let restoreSnapshotIfMissing: typeof import('../src/database/persistence.js').restoreSnapshotIfMissing;
let persistenceStatus: typeof import('../src/database/persistence.js').persistenceStatus;

let server: Server;

beforeAll(async () => {
  server = createServer(() => {
    // The request is accepted and never answered.
  });
  await new Promise<void>((resolve) => server.listen(45999, '127.0.0.1', () => resolve()));
  ({ restoreSnapshotIfMissing, persistenceStatus } = await import('../src/database/persistence.js'));
});

afterAll(async () => {
  // The requests that never got an answer keep the server open.
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('a restore that does not work', () => {
  it('keeps an empty database away from the store', async () => {
    const restored = await restoreSnapshotIfMissing('/tmp/opengtm-restore-test.db');
    expect(restored).toBe(false);
    const status = persistenceStatus();
    expect(status.restore).toBe('timeout');
    // An instance that holds an empty database must never upload it: that
    // would replace the workspace that is still in the store.
    expect(status.uploadsAllowed).toBe(false);
  });
});
