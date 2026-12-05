import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

// The hosted store is replaced by a fake, so nothing leaves the machine.
vi.mock('@libsql/client/http', () => ({
  createClient: () => ({ execute, close: () => undefined }),
}));

function tempFile(name: string): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opengtm-sync-')), name);
}

/** A real SQLite database file, the way the hosted store holds it. */
function sqliteBytes(): Buffer {
  const file = tempFile('source.db');
  const database = new Database(file);
  database.exec('CREATE TABLE example (id TEXT PRIMARY KEY)');
  database.close();
  const bytes = fs.readFileSync(file);
  fs.rmSync(file, { force: true });
  return bytes;
}

describe('the hosted database snapshot', () => {
  beforeEach(() => {
    execute.mockReset();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the http transport, so no platform binary is needed', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'libsql://demo.turso.io');
    const { syncUrl } = await import('../src/database/persistence.js');
    expect(syncUrl()).toBe('https://demo.turso.io');
  });

  it('keeps an address that is already http', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const { syncUrl } = await import('../src/database/persistence.js');
    expect(syncUrl()).toBe('https://demo.turso.io');
  });

  it('stays off when no hosted store is configured', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', '');
    const { isSyncEnabled, persistenceStatus } = await import('../src/database/persistence.js');
    expect(isSyncEnabled).toBe(false);
    expect(persistenceStatus().enabled).toBe(false);
  });

  it('puts the stored database back when the file is missing', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');
    const restored = await restoreSnapshotIfMissing(file);

    expect(restored).toBe(true);
    expect(fs.readFileSync(file)).toEqual(snapshot);
  });

  it('keeps a database file that already has content', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot: sqliteBytes() }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');
    fs.writeFileSync(file, 'already here');

    expect(await restoreSnapshotIfMissing(file)).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('already here');
  });

  it('ignores a stored snapshot that is not a database', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot: new Uint8Array([1, 2, 3]) }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');

    // A file that cannot be opened would keep the deployment from starting.
    expect(await restoreSnapshotIfMissing(file)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('starts empty when the hosted store cannot be reached', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockRejectedValue(new Error('the hosted store is unreachable'));

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');

    await expect(restoreSnapshotIfMissing(file)).resolves.toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('reports that a database was put back', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing, restoreState } = await import('../src/database/persistence.js');
    expect(restoreState()).toBe('none');

    await restoreSnapshotIfMissing(tempFile('opengtm.db'));
    expect(restoreState()).toBe('restored');
  });

  it('reports that a stored snapshot was ignored', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot: new Uint8Array([1, 2, 3]) }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing, restoreState } = await import('../src/database/persistence.js');
    await restoreSnapshotIfMissing(tempFile('opengtm.db'));
    expect(restoreState()).toBe('ignored');
  });

  it('gives up on a store that does not answer', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    vi.stubEnv('RESTORE_TIMEOUT_MS', '1000');
    // A store that never answers must not keep the deployment from starting.
    execute.mockImplementation(() => new Promise(() => {}));

    vi.useFakeTimers();
    try {
      const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
      const promise = restoreSnapshotIfMissing(tempFile('opengtm.db'));
      await vi.advanceTimersByTimeAsync(1_500);
      await expect(promise).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports that a store that did not answer in time was given up on', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    vi.stubEnv('RESTORE_TIMEOUT_MS', '1000');
    execute.mockImplementation(() => new Promise(() => {}));

    vi.useFakeTimers();
    try {
      const { restoreSnapshotIfMissing, restoreState, restoreTimings } = await import(
        '../src/database/persistence.js'
      );
      const promise = restoreSnapshotIfMissing(tempFile('opengtm.db'));
      await vi.advanceTimersByTimeAsync(1_500);
      await expect(promise).resolves.toBe(false);

      expect(restoreState()).toBe('timeout');
      expect(restoreTimings().deadlineFired).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never overwrites the stored database when the restore failed', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockRejectedValue(new Error('the hosted store is unreachable'));

    const {
      flushPendingSnapshot,
      persistenceStatus,
      restoreSnapshotIfMissing,
      restoreState,
      scheduleSnapshot,
    } = await import('../src/database/persistence.js');

    expect(await restoreSnapshotIfMissing(tempFile('opengtm.db'))).toBe(false);
    expect(restoreState()).toBe('failed');
    // The stored workspace is still there, so this instance must not replace it
    // with the empty database it holds.
    expect(persistenceStatus().uploadsAllowed).toBe(false);

    scheduleSnapshot(async () => Buffer.from('an empty database'));
    expect(await flushPendingSnapshot()).toBe(false);

    const insert = execute.mock.calls.find((call) => {
      const statement = call[0];
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      return sql.startsWith('INSERT INTO db_snapshot');
    });
    expect(insert).toBeUndefined();
  });

  it('reports how long each step of the restore took', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing, restoreTimings, persistenceStatus } = await import(
      '../src/database/persistence.js'
    );
    await restoreSnapshotIfMissing(tempFile('opengtm.db'));

    const timings = restoreTimings();
    expect(timings.bytes).toBe(snapshot.length);
    expect(timings.deadlineFired).toBe(false);
    expect(timings.selectMs).toBeGreaterThanOrEqual(0);
    expect(timings.writeMs).toBeGreaterThanOrEqual(0);
    // A restore that worked leaves this instance free to upload again.
    expect(persistenceStatus().uploadsAllowed).toBe(true);
    expect(persistenceStatus().restore).toBe('restored');
  });

  it('reads the store without writing to it', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    await restoreSnapshotIfMissing(tempFile('opengtm.db'));

    // A restore that writes costs a round trip to the primary on every cold
    // start, and the stored snapshot is already there to be read.
    const writes = execute.mock.calls.filter((call) => {
      const statement = call[0];
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      return !sql.startsWith('SELECT');
    });
    expect(writes).toHaveLength(0);
  });

  it('packs the database before it is stored', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async () => ({ rows: [] }));

    const { writeSnapshot } = await import('../src/database/persistence.js');
    const snapshot = sqliteBytes();
    await writeSnapshot(snapshot);

    const insert = execute.mock.calls.find((call) => {
      const statement = call[0];
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      return sql.startsWith('INSERT INTO db_snapshot');
    });
    expect(insert).toBeDefined();

    // The bytes that travel are a gzip stream, so they are a fraction of the
    // size of the database file.
    const args = (insert as unknown as [{ args: unknown[] }])[0].args;
    const stored = args[1] as Buffer;
    expect(stored[0]).toBe(0x1f);
    expect(stored[1]).toBe(0x8b);
    expect(stored.length).toBeLessThan(snapshot.length);
  });

  it('restores a snapshot that was stored before packing', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');

    expect(await restoreSnapshotIfMissing(file)).toBe(true);
    expect(fs.readFileSync(file)).toEqual(snapshot);
  });

  it('treats a store without the table as a store without a snapshot', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockRejectedValue(new Error('SQLITE_ERROR: no such table: db_snapshot'));

    const { restoreSnapshotIfMissing, restoreState, persistenceStatus } = await import(
      '../src/database/persistence.js'
    );

    expect(await restoreSnapshotIfMissing(tempFile('opengtm.db'))).toBe(false);
    expect(restoreState()).toBe('none');
    // Nothing was lost, so this instance may upload again.
    expect(persistenceStatus().uploadsAllowed).toBe(true);
  });

  it('does not upload over a snapshot that another instance stored', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    const snapshot = sqliteBytes();
    let storedAt = '2026-01-01T00:00:00.000Z';
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT snapshot')) return { rows: [{ snapshot, updated_at: storedAt }] };
      if (sql.startsWith('SELECT updated_at')) return { rows: [{ updated_at: storedAt }] };
      return { rows: [] };
    });

    const { flushPendingSnapshot, persistenceStatus, restoreSnapshotIfMissing, scheduleSnapshot } =
      await import('../src/database/persistence.js');

    await restoreSnapshotIfMissing(tempFile('opengtm.db'));

    // Another instance stored a newer snapshot after this one restored.
    storedAt = '2026-02-02T00:00:00.000Z';

    scheduleSnapshot(async () => Buffer.from('database'));
    expect(await flushPendingSnapshot()).toBe(false);

    const insert = execute.mock.calls.find((call) => {
      const statement = call[0];
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      return sql.startsWith('INSERT INTO db_snapshot');
    });
    // The newer snapshot in the store must survive.
    expect(insert).toBeUndefined();
    // The block is not for ever: this instance may still write when it holds
    // at least as much work as the store, so it is not the fatal flag.
    expect(persistenceStatus().uploadsAllowed).toBe(true);
    expect(persistenceStatus().uploadBlocked).toBe(true);
  });

  it('uploads the database after a write', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async () => ({ rows: [] }));

    const { flushPendingSnapshot, persistenceStatus, scheduleSnapshot } = await import(
      '../src/database/persistence.js'
    );
    scheduleSnapshot(async () => Buffer.from('database'));

    expect(await flushPendingSnapshot()).toBe(true);
    expect(persistenceStatus().lastStoredAt).not.toBeNull();

    const insert = execute.mock.calls.find((call) => {
      const statement = call[0];
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      return sql.startsWith('INSERT INTO db_snapshot');
    });
    expect(insert).toBeDefined();
  });
});
