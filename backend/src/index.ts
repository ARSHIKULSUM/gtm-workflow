import { createServer } from 'node:http';
import { logger } from './utils/logger.js';

const log = logger.child('server');

/**
 * Server entrypoint.
 *
 * Vercel's Fastify runtime imports this module and routes requests to the HTTP
 * server it captures, so the server has to be started while the module is
 * being imported.
 *
 * The application itself (fastify, the SQLite database, the migrations) is
 * loaded at runtime instead of at import time. If anything in that chain fails
 * - a dependency that is not in the function bundle, a native module that did
 * not build, a migration that cannot be applied - the reason is reported
 * through the API instead of killing the function with an opaque
 * "FUNCTION_INVOCATION_FAILED".
 */
async function main(): Promise<void> {
  try {
    const [{ default: Fastify }, { startServer }] = await Promise.all([
      import('fastify'),
      import('./http.js'),
    ]);
    void startServer(Fastify);
  } catch (error) {
    startFailureServer(error);
  }
}

/**
 * Answer with the reason the API could not start, so the failure is readable
 * from the dashboard and from the browser.
 */
function startFailureServer(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  log.error('fatal startup error', { err: detail });
  const parsed = Number(process.env.PORT);
  const port = Number.isInteger(parsed) && parsed > 0 ? parsed : 3000;
  const server = createServer((_request, response) => {
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'The OpenGTM API could not start', detail }));
  });
  server.listen(port, () => {
    log.error('failure server listening', { port });
  });
}

void main();
