import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../config/env.js';
import { restoreSnapshotIfMissing, scheduleSnapshot } from './persistence.js';
import * as schema from './schema.js';

/** Absolute path of the backend package root (works from src/ and dist/). */
export const backendRoot = (() => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  let dir = here;
  for (let i = 0; i < 5; i += 1) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { name?: string };
        if (pkg.name === '@opengtm/backend') return dir;
      } catch {
        // ignore malformed package.json
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(here, '..');
})();

/** Repository root = parent of the backend package. */
export const repoRoot = path.resolve(backendRoot, '..');

export function resolveDbPath(url: string): string {
  const raw = url.trim();
  if (raw === ':memory:') return raw;
  if (path.isAbsolute(raw)) return raw;
  return path.resolve(backendRoot, raw);
}

export const dbFile = resolveDbPath(env.DATABASE_URL);
if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });

// A cold start begins with an empty /tmp, so the snapshot in the hosted store
// is put back before the database is opened.
await restoreSnapshotIfMissing(dbFile);

export const sqlite = new Database(dbFile);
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
