import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { startup } from './startup-state.js';

/**
 * The application.
 *
 * The entrypoint (backend/index.cjs) creates the server, starts listening and
 * only then loads this module, because the runtime waits at most one second
 * for a listening server and importing the routes, the database and the
 * integrations takes longer than that.
 *
 * The server belongs to the entrypoint: it is created there and passed in, so
 * the runtime finds it listening no matter how long this module takes. Fastify
 * is told to use that server through its serverFactory, which hands the
 * request handler back to the entrypoint.
 */

/** The handler that answers a request. */
export type RequestHandler = (request: IncomingMessage, response: ServerResponse) => void;

/**
 * Builds the application on the given server and returns the handler that
 * answers the requests.
 */
export async function startApplication(server: Server): Promise<RequestHandler> {
  // "fastify" is imported here, on purpose: the application is not part of
  // the module graph of the entrypoint, so the server is already listening
  // while this import is still running.
  const [{ default: Fastify }, { APP_OPTIONS }, { configureApp, prepareDatabase, startBackgroundWorker }] =
    await Promise.all([import('fastify'), import('./app-options.js'), import('./http.js')]);

  let handler: RequestHandler = function (_request, response) {
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'The OpenGTM API is still starting' }));
  };

  const app = Fastify({
    ...APP_OPTIONS,
    // The server is created by the entrypoint, so the runtime sees it; the
    // application only gets to use it.
    serverFactory: (fastifyHandler) => {
      handler = fastifyHandler as RequestHandler;
      return server;
    },
  });

  prepareDatabase();
  configureApp(app);
  await app.ready();
  startBackgroundWorker();

  startup.ready = true;

  return handler;
}
