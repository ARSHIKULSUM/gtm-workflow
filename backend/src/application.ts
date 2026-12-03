import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { startup } from './startup-state.js';
import { dbFile } from './database/db-path.js';
import { restoreSnapshotIfMissing } from './database/persistence.js';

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
  const startedAt = Date.now();
  startup.startedAt = startedAt;
  // Which file the entrypoint loaded the application from: the deployment can
  // build the service in two ways, and they can run different code.
  startup.module = process.env.OPENGTM_MODULE_SOURCE ?? null;

  // A cold start begins with an empty database file, so the copy in the hosted
  // store is put back before the database module opens it. This happens here,
  // before anything imports the database.
  //
  // It is an await inside a function on purpose: the node builder compiles
  // the service with the CommonJS output format, and a top level await is not
  // allowed there.
  const restoreStart = Date.now();
  await restoreSnapshotIfMissing(dbFile);
  startup.timings.restoreMs = Date.now() - restoreStart;

  // "fastify" is imported here, on purpose: the application is not part of
  // the module graph of the entrypoint, so the server is already listening
  // while this import is still running.
  const importStart = Date.now();
  const [{ default: Fastify }, { APP_OPTIONS }, { configureApp, prepareDatabase, startBackgroundWorker }] =
    await Promise.all([import('fastify'), import('./app-options.js'), import('./http.js')]);
  startup.timings.importMs = Date.now() - importStart;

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

  const readyStart = Date.now();
  prepareDatabase();
  configureApp(app);
  await app.ready();
  startup.timings.readyMs = Date.now() - readyStart;
  startBackgroundWorker();

  startup.ready = true;
  startup.loadedInMs = Date.now() - startedAt;

  return handler;
}
