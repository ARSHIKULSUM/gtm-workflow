import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { registerRoutes } from './api/routes.js';
import { logger } from './utils/logger.js';

const log = logger.child('http');

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });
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
  return app;
}
