import type { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { registerRoutes } from './api/routes.js';
import { env } from './config/env.js';
import { runMigrations } from './database/migrate.js';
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
export const APP_OPTIONS = { logger: false as const, bodyLimit: 5 * 1024 * 1024 };

/**
 * Attach CORS, error handling and every API route to an existing instance.
 */
export async function configureApp(app: FastifyInstance): Promise<void> {
  await app.register(cors, { origin: true });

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

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ error: 'Not found: ' + request.url });
  });

  await registerRoutes(app);
}

/**
 * Start the API: apply the migrations, build the app and listen.
 *
 * The Fastify constructor is passed in because the entrypoint loads it at
 * runtime, so a failure to load it can be reported instead of being fatal.
 */
export async function startServer(Fastify: typeof import('fastify').default): Promise<void> {
  const migrations = runMigrations();
  log.info('database ready', { applied: migrations.applied.length, skipped: migrations.skipped.length });

  const app = Fastify(APP_OPTIONS);
  await configureApp(app);

  if (env.WORKER_ENABLED) startWorker();

  await app.listen({ port: env.PORT, host: env.HOST });
  log.info('OpenGTM API listening', { url: 'http://' + env.HOST + ':' + env.PORT });
}
