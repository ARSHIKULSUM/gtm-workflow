import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../config/env.js';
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

const dbFile = resolveDbPath(env.DATABASE_URL);
if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });

export const sqlite = new Database(dbFile);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });
export type Db = typeof db;
export { schema };
