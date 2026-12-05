import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { backendRoot, dbFile, repoRoot, resolveDbPath } from './db-path.js';
import { restoreState, scheduleSnapshot } from './persistence.js';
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
    logger.child('database').warn('the restored database could not be opened, starting empty', {
      err: String(error),
    });
    fs.rmSync(dbFile, { force: true });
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
export function trimHistory(options: { usageRows?: number; cacheBytes?: number } = {}): { usage: number; cache: number } {
  const usageRows = options.usageRows ?? USAGE_ROWS_KEPT;
  const cacheBytes = options.cacheBytes ?? CACHE_BYTES_KEPT;
  let usage = 0;
  let cache = 0;
  try {
    usage = sqlite
      .prepare(
        'DELETE FROM provider_usage WHERE id IN (SELECT id FROM provider_usage ORDER BY created_at DESC LIMIT -1 OFFSET ?)',
      )
      .run(usageRows).changes;
  } catch (err) {
    logger.child('database').debug('the provider usage could not be trimmed', { err: String(err) });
  }
  try {
    const rows = sqlite
      .prepare('SELECT id, LENGTH(body) AS size FROM http_cache ORDER BY fetched_at DESC')
      .all() as { id: string; size: number | null }[];
    let bytes = 0;
    let keep = rows.length;
    for (const row of rows) {
      bytes += row.size ?? 0;
      if (bytes > cacheBytes) {
        keep = rows.indexOf(row);
        break;
      }
    }
    if (keep < rows.length) {
      cache = sqlite
        .prepare('DELETE FROM http_cache WHERE id IN (SELECT id FROM http_cache ORDER BY fetched_at DESC LIMIT -1 OFFSET ?)')
        .run(keep).changes;
    }
  } catch (err) {
    logger.child('database').debug('the cache could not be trimmed', { err: String(err) });
  }
  if (usage || cache) {
    try {
      const pages = (sqlite.pragma('page_count', { simple: true }) as number) ?? 0;
      const free = (sqlite.pragma('freelist_count', { simple: true }) as number) ?? 0;
      if (pages > 0 && free > pages / 4) {
        sqlite.exec('VACUUM');
        logger.child('database').info('the database was compacted', { pages, free, usage, cache });
      }
    } catch (err) {
      logger.child('database').debug('the database could not be compacted', { err: String(err) });
    }
  }
  return { usage, cache };
}

/** A consistent copy of the database, used for the hosted snapshot. */
export async function backupBytes(): Promise<Buffer> {
  trimHistory();
  const target = path.join(os.tmpdir(), `opengtm-snapshot-${process.pid}-${Date.now()}.db`);
  await sqlite.backup(target);
  try {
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
