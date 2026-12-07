import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import type { Client } from '@libsql/client/http';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { dbFile } from './db-path.js';

const log = logger.child('persistence');

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * The hosted store that keeps the database between cold starts.
 *
 * A Vercel function can only write to /tmp, and /tmp is wiped whenever a new
 * instance starts, so a database file there does not survive. This module
 * keeps a copy of the file in a hosted libSQL database (Turso) and puts that
 * copy back when the function starts.
 *
 * The snapshot is written a moment after the last write, so a burst of writes
 * costs one upload instead of one upload per row.
 */
export const isSyncEnabled = Boolean(env.DATABASE_SYNC_URL);

const SNAPSHOT_TABLE = 'db_snapshot';
const SNAPSHOT_NAME = 'main';

/** The first bytes of every SQLite database file. */
const SQLITE_MAGIC = Buffer.concat([Buffer.from('SQLite format 3', 'binary'), Buffer.from([0])]);

/** The first bytes of every gzip stream. A database file never starts with these. */
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

/** The upload waits a moment, so a burst of writes costs one upload. */
const FLUSH_DEBOUNCE_MS = 1_000;
/**
 * The shortest time between two uploads of the snapshot.
 *
 * Every write used to schedule an upload on its own, and a run that writes
 * hundreds of rows (a sweep of sixty careers pages) uploaded the whole
 * database again and again. That filled the hosted store with a queue of
 * five-megabyte writes, and a cold start that read the store while the queue
 * was busy waited for minutes and gave up: the deployment came up with an
 * empty database. One upload every half a minute is enough to keep the
 * workspace safe and leaves the store readable.
 */
const MIN_UPLOAD_INTERVAL_MS = 30_000;
/** A request never waits longer than this for the upload. */
/**
 * How long a write waits for the upload of the snapshot.
 *
 * The workspace is a SQLite file of tens of megabytes: the copy and the
 * compression take seconds, and the upload over the network takes the rest. A
 * short limit made every write give up before the upload finished, so the
 * work was in the local database only and a cold start brought it back.
 */
const FLUSH_TIMEOUT_MS = 45_000;
/**
 * How long a cold start may wait for the hosted store.
 *
 * The deployment must not depend on a host it cannot reach: an address that
 * does not answer would otherwise keep the application from starting at all.
 *
 * The deadline has to be longer than the store really needs. A read of the
 * snapshot was measured at 34 seconds and at 99 seconds, and a deadline of
 * eight seconds turned those into a deployment that starts with an empty
 * database: the workspace looked lost, and the profile that had been saved
 * was gone from the screen.
 */
const RESTORE_TIMEOUT_MS = env.RESTORE_TIMEOUT_MS;

let client: Client | null = null;
let tableReady = false;
let flushTimer: NodeJS.Timeout | null = null;
let pendingBackup: (() => Promise<Buffer>) | null = null;
let inFlight: Promise<void> | null = null;
let queue: Promise<void> = Promise.resolve();
let lastStoredAt: string | null = null;
let lastStoredBytes = 0;
let lastStoredTransferBytes = 0;
/** When the last upload finished, so the next one waits its turn. */
let lastUploadFinishedAt = 0;

/** What happened to the stored snapshot the last time the application started. */
export type RestoreState = 'none' | 'restored' | 'ignored' | 'timeout' | 'failed';
let lastRestore: RestoreState = 'none';

/**
 * How long each step of the last restore took.
 *
 * A cold start that takes seconds has to be told apart from one that is
 * broken, and that is only possible when every step is measured.
 */
export interface RestoreTimings {
  /** Time spent creating the client for the hosted store. */
  clientMs: number;
  /** Time spent reading the stored snapshot. */
  selectMs: number;
  /** Time spent writing the snapshot to the disk. */
  writeMs: number;
  /** The size of the snapshot that was read, in bytes. */
  bytes: number;
  /** The size that travelled over the network, in bytes. */
  transferBytes: number;
  /** Whether the deadline fired before the store answered. */
  deadlineFired: boolean;
}

let lastRestoreTimings: RestoreTimings = emptyTimings();

/**
 * Whether this instance may write to the hosted store.
 *
 * An instance that could not put the stored database back holds an empty
 * database. Uploading that empty database would destroy the stored workspace,
 * so an instance that did not restore never uploads.
 */
let uploadsAllowed = true;

/**
 * Whether the store holds work that this instance does not have.
 *
 * Two instances can hold the same workspace and write to it at the same time.
 * The one that wrote first keeps the store, and the one that wrote second
 * sees a snapshot that is not the one it restored. This flag says that the
 * store is ahead, so the next write compares the work before it writes.
 */
let uploadBlocked = false;

/**
 * The timestamp of the snapshot this instance restored.
 *
 * Two instances can hold the same workspace and write to it at the same
 * time, and the store keeps one snapshot. An instance that restored an
 * older snapshot must not upload over a newer one, or it replaces work
 * that another instance did after its own restore with work that may be
 * older. The timestamp of the snapshot in the store is what makes that
 * visible.
 */
let restoredSnapshotAt: string | null = null;

function emptyTimings(): RestoreTimings {
  return { clientMs: 0, selectMs: 0, writeMs: 0, bytes: 0, transferBytes: 0, deadlineFired: false };
}

/**
 * The address of the hosted database.
 *
 * The address Turso hands out starts with "libsql://". The HTTP transport is
 * used on purpose: the native transport loads a platform binary that the
 * deployment cannot trace into its function, while the HTTP transport speaks
 * the same protocol with plain JavaScript.
 */
export function syncUrl(): string {
  const raw = (env.DATABASE_SYNC_URL ?? '').trim();
  if (raw.startsWith('libsql://')) return 'https://' + raw.slice('libsql://'.length);
  return raw;
}

/**
 * The client of the hosted store.
 *
 * The package is loaded on demand. It is only needed when a hosted store is
 * configured, and a static import would make the whole application fail to
 * start when it is missing - a local run with a plain database file would
 * never use it, but it would still not start.
 */
async function remote(): Promise<Client> {
  if (!client) {
    const { createClient } = await import('@libsql/client/http');
    client = createClient({
      url: syncUrl(),
      authToken: env.DATABASE_AUTH_TOKEN,
    });
  }
  return client;
}

/**
 * Make sure the table that holds the snapshot exists.
 *
 * Only the first upload creates it. A cold start only reads the store, and a
 * read never creates a table.
 */
async function createTable(): Promise<void> {
  if (tableReady) return;
  await (await remote()).execute(
    'CREATE TABLE IF NOT EXISTS ' + SNAPSHOT_TABLE
      + ' (name TEXT PRIMARY KEY, snapshot BLOB NOT NULL, updated_at TEXT NOT NULL)',
  );
  tableReady = true;
}

/** Whether the store says that the table does not exist yet. */
function isMissingTable(error: unknown): boolean {
  return String(error).includes('no such table');
}

/**
 * Pack the database for the store.
 *
 * A database file is mostly empty pages, so it shrinks to a fraction of its
 * size. The store is reached over the network on every cold start, so the
 * size of the payload is the size of the wait.
 */
async function packSnapshot(bytes: Buffer): Promise<Buffer> {
  return gzipAsync(bytes, { level: 6 });
}

/**
 * Unpack a stored snapshot.
 *
 * A snapshot that was stored before packing was introduced is a plain database
 * file, and is used as it is.
 */
async function unpackSnapshot(bytes: Buffer): Promise<Buffer> {
  if (bytes.length < 2 || bytes[0] !== GZIP_MAGIC[0] || bytes[1] !== GZIP_MAGIC[1]) return bytes;
  return gunzipAsync(bytes);
}

async function insertSnapshot(packed: Buffer, updatedAt: string): Promise<void> {
  await (await remote()).execute({
    sql:
      'INSERT INTO ' + SNAPSHOT_TABLE + ' (name, snapshot, updated_at) VALUES (?, ?, ?)'
      + ' ON CONFLICT(name) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at',
    args: [SNAPSHOT_NAME, packed, updatedAt],
  });
}

/**
 * What the store holds, without reading the snapshot itself.
 *
 * The size is computed by the database, so the answer is a number and a date
 * instead of the whole snapshot. It tells a slow read apart from a store that
 * cannot be reached at all.
 */
export async function storedSnapshotInfo(): Promise<{ updatedAt: string | null; bytes: number }> {
  const result = await (await remote()).execute({
    sql: 'SELECT updated_at, LENGTH(snapshot) AS bytes FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
    args: [SNAPSHOT_NAME],
  });
  const row = result.rows[0] as unknown as { updated_at?: string; bytes?: number } | undefined;
  return { updatedAt: row?.updated_at ?? null, bytes: Number(row?.bytes ?? 0) };
}

/** The snapshot as the store holds it, for the diagnostics. */
export async function readSnapshotBytes(): Promise<number> {
  const result = await (await remote()).execute({
    sql: 'SELECT snapshot FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
    args: [SNAPSHOT_NAME],
  });
  const row = result.rows[0] as unknown as { snapshot?: Uint8Array } | undefined;
  return row?.snapshot ? Buffer.from(row.snapshot).length : 0;
}

/** The timestamp of the snapshot the store holds, when it holds one. */
async function storedSnapshotAt(): Promise<string | null> {
  try {
    const result = await (await remote()).execute({
      sql: 'SELECT updated_at FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
      args: [SNAPSHOT_NAME],
    });
    const row = result.rows[0] as unknown as { updated_at?: string } | undefined;
    return row?.updated_at ?? null;
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

/**
 * The tables that say how much work a database holds.
 *
 * A snapshot that holds fewer rows than the local database is older work.
 * A snapshot that holds more is newer work.
 */
const LINEAGE_TABLES = ['companies', 'contacts', 'enrichment_records', 'buying_signals'];

/** The number of rows of a table, when the table can be read. */
function countRows(database: Database.Database, table: string): number | null {
  try {
    const row = database.prepare('SELECT COUNT(*) AS count FROM ' + table).get() as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  } catch {
    return null;
  }
}

/**
 * Whether a database holds at least as much work as a stored snapshot.
 *
 * The tables that count are the ones that carry the work: the companies that
 * were found, the people who were found and the fields that were filled in.
 * A table the stored snapshot does not have is a table that was added later,
 * and the local database cannot be compared with it, so the answer is no.
 */
export function databaseHoldsAtLeastAsMuch(localPath: string, storedBytes: Buffer): boolean {
  const comparePath = path.join(os.tmpdir(), 'opengtm-compare-' + process.pid + '-' + Date.now() + '.db');
  let stored: Database.Database | null = null;
  let local: Database.Database | null = null;
  try {
    fs.writeFileSync(comparePath, storedBytes);
    stored = new Database(comparePath, { readonly: true });
    local = new Database(localPath, { readonly: true });
    for (const table of LINEAGE_TABLES) {
      const storedCount = countRows(stored, table);
      const localCount = countRows(local, table);
      if (storedCount === null || localCount === null) return false;
      if (localCount < storedCount) return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    try { stored?.close(); } catch { /* the file is gone either way */ }
    try { local?.close(); } catch { /* the file is gone either way */ }
    try { fs.rmSync(comparePath, { force: true }); } catch { /* the file is gone either way */ }
  }
}

/** Whether this instance holds at least as much work as the stored snapshot. */
function holdsAtLeastAsMuch(storedBytes: Buffer): boolean {
  return databaseHoldsAtLeastAsMuch(dbFile, storedBytes);
}

/**
 * The stored snapshot as it is, without changing what this instance restored.
 *
 * The timestamp of the snapshot this instance restored is what says whether
 * the store moved on, so reading the snapshot for a comparison must not
 * change it.
 */
async function storedSnapshotBytes(): Promise<Buffer | null> {
  if (!isSyncEnabled) return null;
  try {
    const result = await (await remote()).execute({
      sql: 'SELECT snapshot FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
      args: [SNAPSHOT_NAME],
    });
    const row = result.rows[0] as unknown as { snapshot?: Uint8Array } | undefined;
    if (!row?.snapshot) return null;
    return await unpackSnapshot(Buffer.from(row.snapshot));
  } catch (error) {
    log.warn('the stored snapshot could not be read for a comparison', { err: String(error) });
    return null;
  }
}

/**
 * Whether this instance may write over the snapshot in the store.
 *
 * An instance that restored the snapshot may write over it: it is the same
 * work. An instance that did not restore it - because a database file was
 * already there - has to prove that it holds at least as much work, or the
 * write would replace the workspace of the store with an older one, or with
 * an empty database.
 */
export function mayOverwriteStore(
  storedAt: string | null,
  restoredAt: string | null,
  holdsAtLeastAsMuchWork: boolean,
): boolean {
  // The store holds nothing to lose.
  if (storedAt === null) return true;
  // The store holds the snapshot this instance restored.
  if (storedAt === restoredAt) return true;
  return holdsAtLeastAsMuchWork;
}

/**
 * Keep this instance from writing to the store.
 *
 * An instance that could not put the stored database back holds an empty
 * database, and an empty database in the store is a lost workspace.
 */
export function blockUploads(reason: string): void {
  uploadsAllowed = false;
  log.warn('this instance will not write to the hosted store', { reason });
}
/**
 * Remove the write-ahead log of a database file.
 *
 * The database runs in write-ahead mode, so the log beside the file holds
 * the pages of the last transactions. A log that belongs to another database
 * is replayed over the file when SQLite opens it, and a restored database
 * that was put back next to an old log reads as the empty database the log
 * was written for. The log of the file that is about to be written is stale
 * by definition, so it goes.
 */
export function clearWriteAheadLogs(dbFile: string): void {
  for (const suffix of ['-wal', '-shm']) {
    try {
      fs.rmSync(dbFile + suffix, { force: true });
    } catch {
      // A log that is not there is a log that is gone.
    }
  }
}
/**
 * Put the database in the store.
 *
 * The table is only created when the store says it does not exist, so an
 * upload does not pay for a write that changes nothing.
 *
 * Returns how many bytes travelled over the network.
 */
async function store(bytes: Buffer): Promise<number> {
  const packed = await packSnapshot(bytes);
  const stored = await storedSnapshotAt();
  if (stored !== null && stored !== restoredSnapshotAt) {
    // The store holds a snapshot that is not the one this instance restored,
    // so another instance wrote after that restore. The timestamp is not a
    // comparison of the work: when this instance holds at least as much as
    // the store, the work it would replace is work it has already done, and
    // it writes. When it holds less, it keeps its hands off the store and
    // tries again on the next write.
    //
    // An instance that never restored the snapshot, because a database file
    // was already there, has no restored timestamp to compare with. It has
    // to prove that it holds at least as much work before it writes, or a
    // local database that is empty or old replaces the workspace.
    const storedBytes = await storedSnapshotBytes();
    const ahead = storedBytes ? holdsAtLeastAsMuch(storedBytes) : false;
    if (!mayOverwriteStore(stored, restoredSnapshotAt, ahead)) {
      uploadBlocked = true;
      throw new Error('the hosted store holds a newer snapshot, so this instance does not upload');
    }
    uploadBlocked = false;
    log.info('the hosted store holds a newer snapshot, but this instance holds at least as much work', {
      restoredSnapshotAt,
      storedAt: stored,
    });
  }
  const updatedAt = new Date().toISOString();
  try {
    await insertSnapshot(packed, updatedAt);
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    await createTable();
    await insertSnapshot(packed, updatedAt);
  }
  restoredSnapshotAt = updatedAt;
  return packed.length;
}

/**
 * Read the stored snapshot, when there is one, and measure how long it took.
 *
 * The read never writes to the store. A cold start needs the snapshot that is
 * already there, and a write on the way in is a round trip to the primary
 * that a restore does not need.
 */
async function readSnapshotWithTimings(timings: RestoreTimings): Promise<Buffer | null> {
  const clientStart = Date.now();
  let store: Client;
  try {
    store = await remote();
  } finally {
    timings.clientMs = Date.now() - clientStart;
  }

  const selectStart = Date.now();
  let result: { rows: unknown[] };
  try {
    result = await store.execute({
      sql: 'SELECT snapshot, updated_at FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
      args: [SNAPSHOT_NAME],
    });
  } catch (error) {
    // The table does not exist yet, so the store holds no snapshot.
    if (isMissingTable(error)) return null;
    throw error;
  } finally {
    timings.selectMs = Date.now() - selectStart;
  }

  const row = result.rows[0] as unknown as { snapshot: Uint8Array; updated_at?: string } | undefined;
  if (!row) return null;
  restoredSnapshotAt = row.updated_at ?? null;
  const stored = Buffer.from(row.snapshot);
  timings.transferBytes = stored.length;
  const bytes = await unpackSnapshot(stored);
  timings.bytes = bytes.length;
  return bytes;
}

/** Read the stored snapshot, when there is one. */
export async function readSnapshot(): Promise<Buffer | null> {
  if (!isSyncEnabled) return null;
  return readSnapshotWithTimings(emptyTimings());
}

/** What happened to the stored snapshot the last time the application started. */
export function restoreState(): RestoreState {
  return lastRestore;
}

/** How long each step of the last restore took. */
export function restoreTimings(): RestoreTimings {
  return { ...lastRestoreTimings };
}

/** Store the given bytes as the snapshot the next cold start restores. */
export async function writeSnapshot(bytes: Buffer): Promise<void> {
  if (!isSyncEnabled || !uploadsAllowed) return;
  const transferBytes = await store(bytes);
  lastUploadFinishedAt = Date.now();
  lastStoredAt = new Date().toISOString();
  lastStoredBytes = bytes.length;
  lastStoredTransferBytes = transferBytes;
  log.info('database snapshot stored', { bytes: bytes.length, transferBytes });
}

/**
 * Put the stored snapshot back, when the database file is new.
 *
 * A function starts with an empty /tmp, so the file is always missing there;
 * the snapshot is what makes the deployment look like the workspace it came
 * from.
 *
 * A hosted store that cannot be reached is never fatal: the deployment starts
 * empty instead of not starting at all. Such an instance never uploads,
 * because its empty database would replace the workspace that is still stored.
 */
export async function restoreSnapshotIfMissing(dbFile: string): Promise<boolean> {
  lastRestore = 'none';
  lastRestoreTimings = emptyTimings();
  uploadsAllowed = true;
  restoredSnapshotAt = null;
  if (!isSyncEnabled || dbFile === ':memory:') return false;
  try {
    if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) return false;
    // The store can be busy writing a snapshot of its own, and a read that
    // takes too long is tried again with the time that is left. An instance
    // that gives up holds an empty database, and an empty database that is
    // uploaded would replace the workspace that is still stored.
    const deadline = Date.now() + RESTORE_TIMEOUT_MS;
    let snapshot: Buffer | null = null;
    let readFailed = false;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const timeLeft = deadline - Date.now();
      if (timeLeft <= 0) break;
      // Every attempt gets a good part of the time that is left, so there is
      // still time for another attempt when the first one was too slow. The
      // first attempt gets the most: a store that is busy with an upload of
      // its own answers slowly, and three slow answers in a row would use up
      // the budget without one of them finishing.
      const share = attempt === 1 ? 0.6 : attempt === 2 ? 0.3 : 1;
      const slice = Math.max(5_000, Math.ceil(timeLeft * share));
      lastRestoreTimings.deadlineFired = false;
      try {
        snapshot = await withDeadline(
          readSnapshotWithTimings(lastRestoreTimings),
          Math.min(timeLeft, slice),
          'the hosted store did not answer in time',
          () => {
            lastRestoreTimings.deadlineFired = true;
          },
        );
        break;
      } catch (error) {
        // A store that cannot be reached at all is not going to answer on the
        // next try either, but a store that was too slow is worth another go.
        // The connection that was too slow is dropped, because a connection
        // that hung once tends to hang again.
        readFailed = true;
        client = null;
        log.warn('the snapshot could not be read from the hosted store', {
          attempt,
          err: String(error),
          timedOut: lastRestoreTimings.deadlineFired,
        });
        if (!lastRestoreTimings.deadlineFired) break;
      }
    }
    if (!snapshot) {
      if (readFailed) {
        // The store did not answer. The stored workspace is still there and
        // this instance holds an empty database, so it keeps its hands off the
        // store: uploading the empty database would destroy the workspace.
        const timedOut = lastRestoreTimings.deadlineFired;
        lastRestore = timedOut ? 'timeout' : 'failed';
        uploadsAllowed = false;
        log.warn('could not restore the database from the hosted snapshot', {
          timedOut,
          timings: lastRestoreTimings,
        });
        return false;
      }
      // The store has nothing to lose: it holds no snapshot at all.
      return false;
    }
    if (!isSqliteFile(snapshot)) {
      lastRestore = 'ignored';
      // A snapshot that is not a database would keep the deployment from
      // starting at all, so it is ignored and replaced by the next one.
      log.warn('the stored snapshot is not a database and was ignored', { bytes: snapshot.length });
      return false;
    }
    // The log of an older database that sat beside the file is replayed over
    // the restored file when SQLite opens it, and the restored database then
    // reads as the empty one the log was written for.
    clearWriteAheadLogs(dbFile);
    const writeStart = Date.now();
    fs.writeFileSync(dbFile, snapshot);
    lastRestoreTimings.writeMs = Date.now() - writeStart;
    lastRestore = 'restored';
    log.info('database restored from the hosted snapshot', { bytes: snapshot.length });
    return true;
  } catch (error) {
    const message = String(error);
    const timedOut = lastRestoreTimings.deadlineFired;
    lastRestore = timedOut ? 'timeout' : 'failed';
    // The stored workspace is still there, and this instance holds an empty
    // database. Uploading it would destroy the stored workspace, so this
    // instance keeps its hands off the store.
    uploadsAllowed = false;
    log.warn('could not restore the database from the hosted snapshot', {
      err: message,
      timedOut,
      timings: lastRestoreTimings,
    });
    return false;
  }
}

/** Store the database again, a moment after the last write. */
export function scheduleSnapshot(backup: () => Promise<Buffer>): void {
  if (!isSyncEnabled || !uploadsAllowed) return;
  pendingBackup = backup;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    void flushPendingSnapshot();
  }, FLUSH_DEBOUNCE_MS);
  // The timer is not unref'd: an unref'd timer is skipped when the event loop
  // has nothing else to do, and an upload that never runs is a write that is
  // never stored.
}

/**
 * Send the pending backup when the turn comes.
 *
 * The timer is not unref'd: a timer that the event loop may skip is a timer
 * that may never fire, and an upload that never runs is a write that is never
 * stored.
 */
function scheduleFlushAfter(delayMs: number): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    void flushPendingSnapshot();
  }, Math.max(0, delayMs));
}

/**
 * Upload the database now and wait for it.
 *
 * The upload is awaited before the answer goes out, so a write is only
 * reported as done once it is safe. The wait is bounded: a slow or failing
 * upload never holds a request longer than the timeout.
 */
export async function flushPendingSnapshot(timeoutMs: number = FLUSH_TIMEOUT_MS): Promise<boolean> {
  if (!isSyncEnabled || !uploadsAllowed) return false;
  const deadline = Date.now() + timeoutMs;
  let stored = false;
  while (pendingBackup || inFlight) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    // An upload that is already running is waited for first: the store takes
    // the writes one after the other, and two uploads at the same time is
    // what fills it with a queue.
    const running = inFlight;
    if (running) {
      try {
        await withTimeout(running, Math.max(1, deadline - Date.now()));
        stored = true;
      } catch (error) {
        // A failed upload never breaks a request: the write stays in the local
        // database and the next write uploads it again.
        log.warn('could not store the database snapshot', { err: String(error) });
        break;
      }
      continue;
    }
    if (!pendingBackup) break;
    // The store is written at most once every half a minute.
    //
    // When the last upload was recent, the backup waits for its turn instead
    // of going up right away. The backup is kept, so the write is not lost:
    // the timer below sends it when the turn comes.
    const wait = MIN_UPLOAD_INTERVAL_MS - (Date.now() - lastUploadFinishedAt);
    if (wait > 0) {
      scheduleFlushAfter(wait);
      break;
    }
    const backup = pendingBackup;
    pendingBackup = null;
    const work = enqueue(async () => {
      const bytes = await backup();
      try {
        const transferBytes = await store(bytes);
        lastStoredAt = new Date().toISOString();
        lastStoredBytes = bytes.length;
        lastStoredTransferBytes = transferBytes;
        log.info('database snapshot stored', { bytes: bytes.length, transferBytes });
      } finally {
        // The turn is used up whether the upload worked or not, so a store
        // that keeps refusing does not turn into a loop of uploads.
        lastUploadFinishedAt = Date.now();
      }
    });
    track(work);
  }
  return stored;
}

/**
 * Give up on a promise that takes too long.
 *
 * The request itself is not cancelled, it is only no longer waited for.
 *
 * The timer is deliberately not unref'd. An unref'd timer is skipped when the
 * event loop has nothing else to do, and a deadline that can be skipped is
 * not a deadline: the cold start would then wait for the store for as long as
 * the store takes, which is exactly the state an application must never be in.
 */
function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  message: string,
  onDeadline?: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onDeadline?.();
      reject(new Error(message));
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Whether the given bytes are a SQLite database file. */
function isSqliteFile(bytes: Buffer): boolean {
  return bytes.length >= SQLITE_MAGIC.length && bytes.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);
}

/**
 * Whether a variable reached the process at all, without showing its value.
 *
 * An empty value and a missing variable look the same after the schema has
 * been applied, and they are fixed in different places, so they are told
 * apart here.
 */
function presence(value: string | undefined): 'absent' | 'empty' | 'present' {
  if (value === undefined) return 'absent';
  return value.trim() === '' ? 'empty' : 'present';
}

/** What the deployment knows about the hosted store. */
export function persistenceStatus(): {
  enabled: boolean;
  pending: boolean;
  lastStoredAt: string | null;
  lastStoredBytes: number;
  lastStoredTransferBytes: number;
  url: 'absent' | 'empty' | 'present';
  token: 'absent' | 'empty' | 'present';
  databasePath: string;
  environment: string;
  restore: RestoreState;
  restoreTimings: RestoreTimings;
  uploadsAllowed: boolean;
  uploadBlocked: boolean;
} {
  return {
    enabled: isSyncEnabled,
    pending: pendingBackup !== null || inFlight !== null,
    lastStoredAt,
    lastStoredBytes,
    // The bytes that travelled over the network, which is what the wait costs.
    lastStoredTransferBytes,
    // The values themselves stay out of the response.
    url: presence(process.env.DATABASE_SYNC_URL),
    token: presence(process.env.DATABASE_AUTH_TOKEN),
    databasePath: env.DATABASE_URL,
    // Which Vercel environment this function runs in.
    environment: process.env.VERCEL_ENV ?? 'absent',
    // What happened to the stored database when this instance started.
    restore: lastRestore,
    restoreTimings: { ...lastRestoreTimings },
    // False means this instance must not overwrite the stored database.
    uploadsAllowed,
    // True means the store holds work this instance does not have, so the
    // next write compares the work before it writes.
    uploadBlocked,
  };
}

/** Uploads run one after the other, so the last one holds the newest data. */
function enqueue(work: () => Promise<void>): Promise<void> {
  const next = queue.then(work, work);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function track(work: Promise<void>): void {
  inFlight = work;
  const clear = () => {
    if (inFlight === work) inFlight = null;
  };
  work.then(clear, clear);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('the snapshot upload took longer than ' + ms + 'ms'));
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
