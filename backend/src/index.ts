import Fastify from 'fastify';
import { APP_OPTIONS, configureApp } from './http.js';
import { env } from './config/env.js';
import { runMigrations } from './database/migrate.js';
import { startWorker } from './workers/worker.js';
import { logger } from './utils/logger.js';

const log = logger.child('server');

/**
 * Server entrypoint.
 *
 * Vercel's Fastify runtime imports this module, captures the HTTP server that
 * listen() creates and routes requests to it, so the server has to be started
 * while the module is being imported.
 *
 * Two things have to stay true for that to work:
 *  1. this file is the one that imports "fastify" - Vercel picks the
 *     entrypoint by looking for app/index/server(.ts|js) and checking which of
 *     them imports "fastify", so no other file with one of those names may
 *     import it at runtime;
 *  2. listen() is called during the import, not from a separate process.
 */
async function main(): Promise<void> {
  const migrations = runMigrations();
  log.info('database ready', { applied: migrations.applied.length, skipped: migrations.skipped.length });

  const app = Fastify(APP_OPTIONS);
  await configureApp(app);

  if (env.WORKER_ENABLED) startWorker();

  await app.listen({ port: env.PORT, host: env.HOST });
  log.info('OpenGTM API listening', { url: 'http://' + env.HOST + ':' + env.PORT });
}

main().catch((err: unknown) => {
  log.error('fatal startup error', { err: String(err) });
  process.exit(1);
});
