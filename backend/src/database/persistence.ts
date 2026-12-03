import fs from 'node:fs';
import { createClient, type Client } from '@libsql/client/http';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const log = logger.child('persistence');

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

/** The upload waits a moment, so a burst of writes costs one upload. */
const FLUSH_DEBOUNCE_MS = 1_000;
/** A request never waits longer than this for the upload. */
const FLUSH_TIMEOUT_MS = 6_000;
/**
 * How long a cold start may wait for the hosted store.
 *
 * The deployment must not depend on a host it cannot reach: an address that
 * does not answer would otherwise keep the application from starting at all.
 */
const RESTORE_TIMEOUT_MS = 8_000;

let client: Client | null = null;
let tableReady = false;
let flushTimer: NodeJS.Timeout | null = null;
let pendingBackup: (() => Promise<Buffer>) | null = null;
let inFlight: Promise<void> | null = null;
let queue: Promise<void> = Promise.resolve();
let lastStoredAt: string | null = null;
let lastStoredBytes = 0;

/** What happened to the stored snapshot the last time the application started. */
type RestoreState = 'none' | 'restored' | 'ignored';
let lastRestore: RestoreState = 'none';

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

function remote(): Client {
  if (!client) {
    client = createClient({
      url: syncUrl(),
      authToken: env.DATABASE_AUTH_TOKEN,
    });
  }
  return client;
}

async function ensureTable(): Promise<void> {
  if (tableReady) return;
  await remote().execute(
    'CREATE TABLE IF NOT EXISTS ' + SNAPSHOT_TABLE
      + ' (name TEXT PRIMARY KEY, snapshot BLOB NOT NULL, updated_at TEXT NOT NULL)',
  );
  tableReady = true;
}

async function store(bytes: Buffer): Promise<void> {
  await ensureTable();
  await remote().execute({
    sql:
      'INSERT INTO ' + SNAPSHOT_TABLE + ' (name, snapshot, updated_at) VALUES (?, ?, ?)'
      + ' ON CONFLICT(name) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at',
    args: [SNAPSHOT_NAME, bytes, new Date().toISOString()],
  });
}

/** Read the stored snapshot, when there is one. */
export async function readSnapshot(): Promise<Buffer | null> {
  if (!isSyncEnabled) return null;
  await ensureTable();
  const result = await remote().execute({
    sql: 'SELECT snapshot FROM ' + SNAPSHOT_TABLE + ' WHERE name = ?',
    args: [SNAPSHOT_NAME],
  });
  const row = result.rows[0] as unknown as { snapshot: Uint8Array } | undefined;
  if (!row) return null;
  return Buffer.from(row.snapshot);
}

/** What happened to the stored snapshot the last time the application started. */
export function restoreState(): RestoreState {
  return lastRestore;
}

/** Store the given bytes as the snapshot the next cold start restores. */
export async function writeSnapshot(bytes: Buffer): Promise<void> {
  if (!isSyncEnabled) return;
  await store(bytes);
  lastStoredAt = new Date().toISOString();
  lastStoredBytes = bytes.length;
  log.info('database snapshot stored', { bytes: bytes.length });
}

/**
 * Put the stored snapshot back, when the database file is new.
 *
 * A function starts with an empty /tmp, so the file is always missing there;
 * the snapshot is what makes the deployment look like the workspace it came
 * from.
 *
 * A hosted store that cannot be reached is never fatal: the deployment starts
 * empty instead of not starting at all.
 */
export async function restoreSnapshotIfMissing(dbFile: string): Promise<boolean> {
  lastRestore = 'none';
  if (!isSyncEnabled || dbFile === ':memory:') return false;
  try {
    if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) return false;
    const snapshot = await withDeadline(
      readSnapshot(),
      RESTORE_TIMEOUT_MS,
      'the hosted store did not answer in time',
    );
    if (!snapshot) return false;
    if (!isSqliteFile(snapshot)) {
      lastRestore = 'ignored';
      // A snapshot that is not a database would keep the deployment from
      // starting at all, so it is ignored and replaced by the next one.
      log.warn('the stored snapshot is not a database and was ignored', { bytes: snapshot.length });
      return false;
    }
    fs.writeFileSync(dbFile, snapshot);
    lastRestore = 'restored';
    log.info('database restored from the hosted snapshot', { bytes: snapshot.length });
    return true;
  } catch (error) {
    log.warn('could not restore the database from the hosted snapshot', { err: String(error) });
    return false;
  }
}

/** Store the database again, a moment after the last write. */
export function scheduleSnapshot(backup: () => Promise<Buffer>): void {
  if (!isSyncEnabled) return;
  pendingBackup = backup;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    void flushPendingSnapshot();
  }, FLUSH_DEBOUNCE_MS);
  flushTimer.unref?.();
}

/**
 * Upload the database now and wait for it.
 *
 * The upload is awaited before the answer goes out, so a write is only
 * reported as done once it is safe. The wait is bounded: a slow or failing
 * upload never holds a request longer than the timeout.
 */
export async function flushPendingSnapshot(timeoutMs: number = FLUSH_TIMEOUT_MS): Promise<boolean> {
  if (!isSyncEnabled) return false;
  const deadline = Date.now() + timeoutMs;
  let stored = false;
  while (pendingBackup || inFlight) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pendingBackup) {
      const backup = pendingBackup;
      pendingBackup = null;
      const work = enqueue(async () => {
        const bytes = await backup();
        await store(bytes);
        lastStoredAt = new Date().toISOString();
        lastStoredBytes = bytes.length;
        log.info('database snapshot stored', { bytes: bytes.length });
      });
      track(work);
    }
    const target = inFlight;
    if (!target) break;
    try {
      await withTimeout(target, Math.max(1, deadline - Date.now()));
      stored = true;
    } catch (error) {
      // A failed upload never breaks a request: the write stays in the local
      // database and the next write uploads it again.
      log.warn('could not store the database snapshot', { err: String(error) });
      break;
    }
  }
  return stored;
}

/**
 * Give up on a promise that takes too long.
 *
 * The request itself is not cancelled, it is only no longer waited for.
 */
function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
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
  url: 'absent' | 'empty' | 'present';
  token: 'absent' | 'empty' | 'present';
  databasePath: string;
  environment: string;
} {
  return {
    enabled: isSyncEnabled,
    pending: pendingBackup !== null || inFlight !== null,
    lastStoredAt,
    lastStoredBytes,
    // The values themselves stay out of the response.
    url: presence(process.env.DATABASE_SYNC_URL),
    token: presence(process.env.DATABASE_AUTH_TOKEN),
    databasePath: env.DATABASE_URL,
    // Which Vercel environment this function runs in.
    environment: process.env.VERCEL_ENV ?? 'absent',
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
    timer.unref?.();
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
