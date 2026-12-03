import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Fail the build - loudly, in the build log - when the service is not
 * self-contained.
 *
 * A serverless bundle can only contain files that live inside the service
 * root, so the SQL migrations, the entrypoint and the compiled server have to
 * be there before the function is created. Checking this at build time turns a
 * runtime "FUNCTION_INVOCATION_FAILED" into a build error that names the
 * problem.
 */
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
const entrypoint = path.join(backendRoot, 'index.cjs');
const compiledServer = path.join(backendRoot, 'dist', 'application.js');

const problems = [];

if (!fs.existsSync(migrationsDir)) {
  problems.push('missing migrations directory: ' + migrationsDir);
} else {
  const sqlFiles = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  if (sqlFiles.length === 0) problems.push('no .sql files in ' + migrationsDir);
}

if (!fs.existsSync(entrypoint)) {
  problems.push('missing entrypoint: ' + entrypoint);
}

if (!fs.existsSync(compiledServer)) {
  problems.push('missing compiled server: ' + compiledServer);
}

/** Every file of a directory that ends with the given suffix. */
function filesWithSuffix(dir, suffix) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  const walk = (current) => {
    for (const name of fs.readdirSync(current)) {
      const full = path.join(current, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(suffix)) found.push(full);
    }
  };
  walk(dir);
  return found;
}

/**
 * The node builder compiles the service with the CommonJS output format, and
 * a top level await cannot be compiled that way. A top level await in the
 * database module broke the deployment on Vercel with "Top-level await is
 * currently not supported with the 'cjs' output format", and the build log
 * only said which file was at fault. The files are compiled here, in the same
 * output format, so the build stops with the same message before the
 * deployment does.
 */
async function checkTopLevelAwait() {
  let transform;
  try {
    ({ transform } = await import('esbuild'));
  } catch {
    problems.push('esbuild is not installed, so the top level await check could not run');
    return;
  }

  const files = [
    ...filesWithSuffix(path.join(backendRoot, 'src'), '.ts'),
    ...filesWithSuffix(path.join(backendRoot, 'dist'), '.js'),
  ];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    try {
      await transform(source, { loader: file.endsWith('.ts') ? 'ts' : 'js', format: 'cjs' });
    } catch (error) {
      const messages = Array.isArray(error?.errors) ? error.errors : [];
      const topLevelAwait = messages.some((message) => String(message.text).includes('Top-level await'));
      if (topLevelAwait) {
        problems.push('top level await in ' + path.relative(backendRoot, file));
      }
    }
  }
}

await checkTopLevelAwait();

if (problems.length > 0) {
  console.error('[backend] build check failed:');
  for (const problem of problems) console.error('  - ' + problem);
  process.exit(1);
}

console.log('[backend] build check passed (entrypoint + migrations + compiled server present, no top level await)');
