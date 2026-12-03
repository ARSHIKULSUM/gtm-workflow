import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { startup } from './src/startup-state.js';

/**
 * Server entrypoint.
 *
 * It sits at the root of the service, so the function's handler is "index.js" -
 * the name the framework preset's runtime looks for. A file deeper in the tree
 * ("src/index.ts") is detected as well, but then the handler does not match
 * what the runtime expects and the function cannot be invoked at all.
 *
 * Vercel's runtime imports this module, grabs the HTTP server it finds
 * listening, and waits at most one second for it. Two things follow from that:
 *
 * - this file must not import the application. Importing the routes, the
 *   database and the integrations takes about a thousand modules and longer
 *   than the runtime is willing to wait, which is what made every request
 *   fail with FUNCTION_INVOCATION_FAILED.
 * - the server has to listen before anything else happens, so it is created
 *   and started here, in the first few milliseconds.
 *
 * The application is loaded in the background and takes over the server when
 * it is ready. A request that arrives before that waits for the application
 * instead of reaching an empty server, and an application that cannot start is
 * reported as HTTP 503 with the reason instead of an opaque
 * "FUNCTION_INVOCATION_FAILED".
 */
const port = Number(process.env.PORT) || (process.env.VERCEL ? 3000 : 4000);
const host = process.env.HOST || '0.0.0.0';

type FastifyHandler = (request: IncomingMessage, response: ServerResponse) => void;

let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

/** Replaced by the application handler once the application is loaded. */
let applicationHandler: FastifyHandler = (_request, response) => {
  sendNotReady(response);
};

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  void handle(request, response);
});

server.on('error', (error: Error) => {
  log('error', 'server error', { err: error.message });
});

// Start listening immediately: this is what the runtime captures.
server.listen(port, host);

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!startup.ready && !startup.error) {
    await ready;
  }
  applicationHandler(request, response);
}

function sendNotReady(response: ServerResponse): void {
  response.writeHead(503, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      error: startup.error ? 'The OpenGTM API could not start' : 'The OpenGTM API is still starting',
      detail: startup.error ?? undefined,
      startup,
    }),
  );
}

function log(level: 'info' | 'error', msg: string, meta: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, scope: 'opengtm:server', msg, ...meta });
  if (level === 'error') console.error(line);
  else console.log(line);
}

const startedAt = Date.now();

void (async () => {
  // "fastify" is imported here, on purpose: the framework preset looks for a
  // literal fastify import when it picks the entrypoint, and the bundler
  // traces the import into the function bundle.
  const [{ default: Fastify }, { APP_OPTIONS }, { configureApp, prepareDatabase, startBackgroundWorker }] =
    await Promise.all([import('fastify'), import('./src/app-options.js'), import('./src/http.js')]);

  const app = Fastify({
    ...APP_OPTIONS,
    // The server is created here, so the runtime sees it; the application only
    // gets to use it, the request handling stays with the handler above.
    serverFactory: (handler) => {
      applicationHandler = handler;
      return server;
    },
  });

  prepareDatabase();
  configureApp(app);
  await app.ready();
  startBackgroundWorker();

  startup.ready = true;
  startup.loadedInMs = Date.now() - startedAt;
  markReady();
  log('info', 'OpenGTM API ready', { loadedInMs: startup.loadedInMs });
})().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  startup.error = detail;
  startup.loadedInMs = Date.now() - startedAt;
  markReady();
  log('error', 'fatal startup error', { err: detail });
});
