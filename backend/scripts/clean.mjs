import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Remove the compiled output before a build.
 *
 * tsc does not delete files of sources that no longer exist, and a stale
 * dist/app.js would be picked as the Vercel entrypoint instead of dist/index.js
 * (the entrypoint is the app/index/server file that imports fastify).
 */
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(backendRoot, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
console.log('[clean] removed ' + path.relative(backendRoot, dist));