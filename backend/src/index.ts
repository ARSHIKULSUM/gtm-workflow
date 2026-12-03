import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import Fastify from 'fastify';
import { APP_OPTIONS } from './app-options.js';
import { env } from './config/env.js';
import { startup } from './startup-state.js';
import { logger } from './utils/logger.js';

const log = logger.child('server');

/**
 * Server entrypoint.
 *
 * Vercel's runtime imports this module and grabs the HTTP server it finds
 * listening, but it only waits one second for it. Loading the whole
 * application - routes, database, integrations - takes longer than that, so
 * the server starts listening first and the application is loaded in the
 * background. A request that arrives in the meantime waits for the
 * application instead of reaching an empty server, and a start-up failure is
 * reported as HTTP 503 with the reason instead of an opaque
 * "FUNCTION_INVOCATION_FAILED".
 *
 * "fastify" is imported statically on purpose: it is what the framework preset
 * looks for when it picks the entrypoint, and it is what the bundler traces
 * into the function bundle.
 */
const server = createServer();

let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

const app = Fastify({
  ...APP_OPTIONS,
  serverFactory: (handler) => {
    server.on('request', (request: IncomingMessage, response: ServerResponse) => {
      void ready
        .then(() => {
          if (startup.error) {
            sendStartupError(response, startup.error);
            return;
          }
          handler(request, response);
        })
        .catch((error: unknown) => {
          sendStartupError(response, error instanceof Error ? error.message : String(error));
        });
    });
    return server;
  },
});

// Start listening immediately: this is what the runtime captures, and it has
// to happen before the application modules are loaded.
server.on('error', (error: Error) => {
  log.error('server error', { err: error.message });
});
server.listen(env.PORT, env.HOST);

void (async () => {
  const { configureApp, prepareDatabase, startBackgroundWorker } = await import('./http.js');
  prepareDatabase();
  configureApp(app);
  await app.ready();
  startBackgroundWorker();
  startup.ready = true;
  markReady();
  log.info('OpenGTM API ready', { url: 'http://' + env.HOST + ':' + env.PORT });
})().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  startup.error = detail;
  log.error('fatal startup error', { err: detail });
  markReady();
});

/** Answer with the reason the API could not start, so the failure is readable. */
function sendStartupError(response: ServerResponse, detail: string): void {
  response.writeHead(503, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'The OpenGTM API could not start', detail }));
}
