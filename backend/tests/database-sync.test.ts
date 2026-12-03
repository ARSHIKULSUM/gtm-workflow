import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

// The hosted store is replaced by a fake, so nothing leaves the machine.
vi.mock('@libsql/client/http', () => ({
  createClient: () => ({ execute, close: () => undefined }),
}));

function tempFile(name: string): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opengtm-sync-')), name);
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
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot: new Uint8Array([1, 2, 3]) }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');
    const restored = await restoreSnapshotIfMissing(file);

    expect(restored).toBe(true);
    expect(fs.readFileSync(file)).toEqual(Buffer.from([1, 2, 3]));
  });

  it('keeps a database file that already has content', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [{ snapshot: new Uint8Array([9, 9, 9]) }] };
      return { rows: [] };
    });

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');
    fs.writeFileSync(file, 'already here');

    expect(await restoreSnapshotIfMissing(file)).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('already here');
  });

  it('starts empty when the hosted store cannot be reached', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockRejectedValue(new Error('the hosted store is unreachable'));

    const { restoreSnapshotIfMissing } = await import('../src/database/persistence.js');
    const file = tempFile('opengtm.db');

    await expect(restoreSnapshotIfMissing(file)).resolves.toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('uploads the database after a write', async () => {
    vi.stubEnv('DATABASE_SYNC_URL', 'https://demo.turso.io');
    execute.mockImplementation(async (statement: unknown) => {
      const sql = typeof statement === 'string' ? statement : (statement as { sql: string }).sql;
      if (sql.startsWith('SELECT')) return { rows: [] };
      return { rows: [] };
    });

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
