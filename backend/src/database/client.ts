import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { backendRoot, dbFile, repoRoot, resolveDbPath } from './db-path.js';
import { blockUploads, clearWriteAheadLogs, restoreState, scheduleSnapshot } from './persistence.js';
import { logger } from '../utils/logger.js';
import * as schema from './schema.js';

// The path lives in its own module, so the application can put a stored
// database back before this module opens it.
export { backendRoot, repoRoot, resolveDbPath };

export const sqlite = (() => {
  try {
    return new Database(dbFile);
  } catch (error) {
    // A file that was just restored and cannot be opened must not keep the
    // deployment from starting: it is removed and the application starts with
    // an empty database. A file that was already there is a real problem and
    // is reported.
    if (restoreState() !== 'restored') throw error;
    // The restored database cannot be opened. It is kept aside instead of
    // being thrown away, and this instance never writes to the store: an
    // empty database in the store is a lost workspace.
    const kept = dbFile + '.restore-failed.db';
    try {
      fs.copyFileSync(dbFile, kept);
    } catch {
      // The copy is a courtesy, not a requirement.
    }
    blockUploads('the restored database could not be opened');
    logger.child('database').warn('the restored database could not be opened, starting empty', {
      err: String(error),
      kept,
    });
    fs.rmSync(dbFile, { force: true });
    // The log of the file that was removed would be replayed over the next
    // database that is put back at this path.
    clearWriteAheadLogs(dbFile);
    return new Database(dbFile);
  }
})();
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

/**
 * How much of the history is kept.
 *
 * The provider usage says how often every provider was asked, and the cache
 * holds pages that were read. Neither is the workspace: both grow with every
 * run, and a snapshot that carries them is a snapshot that a cold start has
 * to read back over the network. The workspace is a thousand companies and
 * their people, and that has to fit in the time a cold start has.
 */
const USAGE_ROWS_KEPT = 5_000;
const CACHE_BYTES_KEPT = 4_000_000;

/**
 * Drop the oldest history, so the snapshot stays small.
 *
 * The rows are dropped before the copy is taken, so the copy itself is
 * small, and the freed pages are given back with a vacuum.
 */
/**
 * Drop the history from the copy of the database.
 *
 * The copy is a file of its own, so the pages that are freed can be given
 * back with a vacuum, which cannot be done while the workspace is in use.
 * The workspace keeps its history; only the copy that travels to the store
 * is small.
 */
export function trimCopy(file: string, options: { usageRows?: number; cacheBytes?: number } = {}): void {
  const usageRows = options.usageRows ?? USAGE_ROWS_KEPT;
  const cacheBytes = options.cacheBytes ?? CACHE_BYTES_KEPT;
  const copy = new Database(file);
  try {
    copy.exec(
      'DELETE FROM provider_usage WHERE id IN (SELECT id FROM provider_usage ORDER BY created_at DESC LIMIT -1 OFFSET ' +
        usageRows +
        ')',
    );
    const rows = copy.prepare('SELECT id, LENGTH(body) AS size FROM http_cache ORDER BY fetched_at DESC').all() as {
      id: string;
      size: number | null;
    }[];
    let bytes = 0;
    let keep = rows.length;
    for (let index = 0; index < rows.length; index += 1) {
      bytes += rows[index].size ?? 0;
      if (bytes > cacheBytes) {
        keep = index;
        break;
      }
    }
    if (keep < rows.length) {
      copy.exec('DELETE FROM http_cache WHERE id IN (SELECT id FROM http_cache ORDER BY fetched_at DESC LIMIT -1 OFFSET ' + keep + ')');
    }
    copy.exec('VACUUM');
  } catch (err) {
    logger.child('database').warn('the copy of the database could not be trimmed', { err: String(err) });
  } finally {
    copy.close();
  }
}

/** A consistent copy of the database, used for the hosted snapshot. */
export async function backupBytes(): Promise<Buffer> {
  const target = path.join(os.tmpdir(), `opengtm-snapshot-${process.pid}-${Date.now()}.db`);
  await sqlite.backup(target);
  try {
    trimCopy(target);
    return fs.readFileSync(target);
  } finally {
    fs.rmSync(target, { force: true });
  }
}

// Every write stores the database in the hosted store a moment later, so the
// data survives the next cold start.
const prepareStatement = sqlite.prepare.bind(sqlite);
sqlite.prepare = ((sql: string) => {
  const statement = prepareStatement(sql);
  const runStatement = statement.run.bind(statement);
  statement.run = ((...args: unknown[]) => {
    const result = runStatement(...args);
    scheduleSnapshot(backupBytes);
    return result;
  }) as typeof statement.run;
  return statement;
}) as typeof sqlite.prepare;

export const db = drizzle(sqlite, { schema });
export type Db = typeof db;
export { schema };
