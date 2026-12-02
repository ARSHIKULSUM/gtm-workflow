#!/usr/bin/env node
/**
 * Copy the plain SQL migrations into the compiled output.
 *
 * A serverless function bundle can only contain files from inside the service
 * root, and the canonical migrations live in the repository folder
 * "database/migrations". Copying them to "dist/database/migrations" gives the
 * runtime a static path that the bundler can trace (see
 * backend/src/database/migrate.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(backendRoot, '..', 'database', 'migrations');
const target = path.join(backendRoot, 'dist', 'database', 'migrations');

if (!fs.existsSync(source)) {
  console.error('[copy-migrations] migration source directory not found: ' + source);
  console.error('[copy-migrations] the repository root (with database/migrations) has to be present for the build.');
  process.exit(1);
}

fs.mkdirSync(target, { recursive: true });
const files = fs.readdirSync(source).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) {
  fs.copyFileSync(path.join(source, file), path.join(target, file));
}
console.log('[copy-migrations] copied ' + files.length + ' migration file(s) to ' + path.relative(backendRoot, target));
