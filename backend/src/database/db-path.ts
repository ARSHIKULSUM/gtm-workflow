import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

/**
 * Where the database file lives.
 *
 * This module holds the path on its own, without opening the database, so the
 * application can put a stored database back before anything opens it.
 */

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
