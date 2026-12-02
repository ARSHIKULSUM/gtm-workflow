import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { registerRoutes } from './api/routes.js';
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
