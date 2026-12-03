import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Fail the build - loudly, in the build log - when the service is not
 * self-contained.
 *
 * A serverless bundle can only contain files that live inside the service
 * root, so the SQL migrations and the compiled entrypoint have to be there
 * before the function is created. Checking this at build time turns a runtime
 * "FUNCTION_INVOCATION_FAILED" into a build error that names the problem.
 */
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
const entrypoint = path.join(backendRoot, 'dist', 'index.js');

const problems = [];

if (!fs.existsSync(migrationsDir)) {
  problems.push('missing migrations directory: ' + migrationsDir);
} else {
  const sqlFiles = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  if (sqlFiles.length === 0) problems.push('no .sql files in ' + migrationsDir);
}

if (!fs.existsSync(entrypoint)) {
  problems.push('missing compiled entrypoint: ' + entrypoint);
}

if (problems.length > 0) {
  console.error('[backend] build check failed:');
  for (const problem of problems) console.error('  - ' + problem);
  process.exit(1);
}

console.log('[backend] build check passed (migrations + entrypoint present)');
