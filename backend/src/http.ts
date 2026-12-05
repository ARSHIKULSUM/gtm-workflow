import type { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { registerRoutes } from './api/routes.js';
import { APP_OPTIONS } from './app-options.js';
import { env } from './config/env.js';
import { runMigrations } from './database/migrate.js';
import { backupBytes } from './database/client.js';
import { flushPendingSnapshot, scheduleSnapshot } from './database/persistence.js';
import { pruneHttpCache } from './integrations/http/client.js';
import { startWorker } from './workers/worker.js';
import { logger } from './utils/logger.js';

const log = logger.child('http');

/**
 * Options shared by every Fastify instance.
 *
 * This module deliberately lives outside Vercel's entrypoint candidate names
 * (app / index / server): the file Vercel loads has to be the one that imports
 * "fastify", so the shared setup lives here and src/index.ts imports it.
 */
export { APP_OPTIONS };

/**
 * Attach CORS, error handling and every API route to an existing instance.
 *
 * Everything in here is synchronous on purpose: the routes have to exist before
 * the instance is readied, and the instance is readied in the background.
 */
export function configureApp(app: FastifyInstance): void {
  app.register(cors, { origin: true });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const status = error.statusCode ?? 500;
    log.error('request failed', {
      method: request.method,
      url: request.url,
      status,
      error: error.message,
    });
    reply.status(status).send({
      error: status >= 500 ? 'Internal server error' : error.message,
      detail: error.message,
    });
  });

  // A write is only reported as done once the database is in the hosted
  // store, so the answer waits for the upload. The upload is bounded and a
  // failure never breaks the answer.
  //
  // The store is written at most once every half a minute, because a run
  // that writes hundreds of rows would otherwise fill the store with a queue
  // of uploads and the next cold start would not be able to read it. A write
  // that arrives between two uploads stays pending and goes up with the next
  // one; /api/health says when the store was last written.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      await flushPendingSnapshot();
    }
    return payload;
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ error: 'Not found: ' + request.url });
  });

  // registerRoutes only awaits inside request handlers, so the routes are
  // registered synchronously. The promise is still guarded so a rejection can
  // never become an unhandled rejection.
  void registerRoutes(app).catch((error: unknown) => {
    log.error('route registration failed', {
      err: error instanceof Error ? error.message : String(error),
    });
  });
}

/**
 * Apply the pending migrations.
 *
 * This runs before the routes are served, so a request never hits a table that
 * does not exist yet.
 */
export function prepareDatabase(): void {
  const migrations = runMigrations();
  log.info('database ready', { applied: migrations.applied.length, skipped: migrations.skipped.length });
  // The cached pages of every crawl are the biggest part of the database, and
  // the database is uploaded after every write. Old pages go first.
  const pruned = pruneHttpCache();
  if (pruned > 0) log.info('the http cache was pruned', { pruned });
  // The schema may have changed, so the hosted snapshot is refreshed.
  scheduleSnapshot(backupBytes);
}

/**
 * Start the background worker, when the deployment runs it.
 *
 * A serverless function is not a long-lived process, so the worker stays off
 * there and the work is done through the explicit /run endpoints.
 */
export function startBackgroundWorker(): void {
  if (env.WORKER_ENABLED) startWorker();
}
