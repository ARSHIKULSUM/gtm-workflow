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

/** A consistent copy of the database, used for the hosted snapshot. */
export async function backupBytes(): Promise<Buffer> {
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
