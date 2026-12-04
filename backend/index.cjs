'use strict';

const { createServer } = require('node:http');

/**
 * The entrypoint of the backend service.
 *
 * It is CommonJS on purpose. The runtime may load the handler with require()
 * or with import(), and a .cjs file is CommonJS in every case, while a .js
 * file depends on the "type" field of the nearest package.json.
 *
 * Three rules shape this file:
 *
 * - The server has to listen before anything else happens. The runtime grabs
 *   the HTTP server it finds listening and waits at most one second for it.
 *   Importing the whole application takes longer than that, which is what
 *   made every request fail with FUNCTION_INVOCATION_FAILED.
 * - A request that arrives while the application is still loading is held
 *   until it is ready. Answering with 503 straight away would let the
 *   instance go idle, and an idle instance can be frozen by the platform:
 *   a frozen process runs no timer, so the deadline of the database restore
 *   would not fire until something woke the instance again. Holding the
 *   request keeps the instance busy and the deadline running.
 * - Nothing here may throw. A dead process answers every request with
 *   FUNCTION_INVOCATION_FAILED and no explanation, so failures are logged
 *   and the server keeps answering with a readable error.
 *
 * The application itself is loaded in the background from one of two places:
 * the TypeScript compiled in place next to the sources, or the output of the
 * build command. Which one exists depends on how the platform built the
 * service, so both are tried and the reason for every attempt is reported.
 */
const port = Number(process.env.PORT) || (process.env.VERCEL ? 3000 : 4000);
const host = process.env.HOST || '0.0.0.0';
/**
 * How long a request may wait for the application to finish loading.
 *
 * The wait has to be longer than the database restore needs, because the
 * restore is part of the start-up: a request that is answered while the
 * restore is still running is answered by an instance with an empty
 * workspace, and the workspace looks lost.
 */
const startWaitMs = Number(process.env.OPENGTM_START_WAIT_MS || 150_000);

let applicationHandler = null;
let startupError = null;
let loadedFrom = null;
const attempts = [];
let readyState = 'loading';
let resolveReady = null;
const readyPromise = new Promise((resolve) => {
  resolveReady = resolve;
});

function message(error) {
  if (!error) return 'unknown error';
  if (typeof error === 'string') return error;
  return error.message ? error.message : String(error);
}

function log(level, msg, meta) {
  const line = JSON.stringify(Object.assign({ ts: new Date().toISOString(), level, scope: 'opengtm:server', msg }, meta || {}));
  if (level === 'error') console.error(line);
  else console.log(line);
}

function sendJson(response, status, payload) {
  try {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  } catch (error) {
    // The connection is already gone, there is nothing left to send.
  }
}

/**
 * Resolves after the given milliseconds.
 *
 * The timer is deliberately not unref'd. This timer is the only thing that
 * keeps a held request alive, and an unref'd timer is skipped when the event
 * loop has nothing else to do: the instance would then look idle to the
 * platform, and an idle instance can be frozen, and a frozen process runs no
 * timer at all.
 */
function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(() => resolve('timeout'), ms);
  });
}

const server = createServer(function (request, response) {
  handle(request, response).catch((error) => {
    try {
      sendJson(response, 500, { error: 'The request could not be handled', detail: message(error) });
    } catch (nested) {
      // The response is gone already.
    }
  });
});

async function handle(request, response) {
  if (!applicationHandler) {
    // The application is still loading. The request is held, because an
    // instance that answers and goes idle can be frozen by the platform, and
    // a frozen instance runs no timer.
    const ready = await Promise.race([readyPromise, wait(startWaitMs)]);
    if (ready === 'timeout' || readyState !== 'ready' || !applicationHandler) {
      sendJson(response, startupError ? 500 : 503, {
        error: startupError ? 'The OpenGTM API could not start' : 'The OpenGTM API is still starting',
        detail: startupError || undefined,
        startup: { loadedFrom: loadedFrom, attempts: attempts },
      });
      return;
    }
  }
  applicationHandler(request, response);
}

process.on('unhandledRejection', function (reason) {
  log('error', 'unhandled rejection', { err: message(reason) });
});
process.on('uncaughtException', function (error) {
  log('error', 'uncaught exception', { err: message(error) });
});
server.on('error', function (error) {
  log('error', 'server error', { err: error.message });
});

// Start listening immediately: this is what the runtime captures.
server.listen(port, host);
log('info', 'OpenGTM API listening', { port: port, host: host });

function startOf(module) {
  const candidates = [
    module && module.startApplication,
    module && module.default && module.default.startApplication,
    module && typeof module.default === 'function' ? module.default : null,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return null;
}

(async function () {
  // The specifiers are written out one by one on purpose: a bundler can only
  // follow an import with a literal path.
  try {
    const module = await import('./src/application.js');
    const start = startOf(module);
    if (!start) throw new Error('the module does not export startApplication');
    process.env.OPENGTM_MODULE_SOURCE = './src/application.js';
    applicationHandler = await start(server);
    loadedFrom = './src/application.js';
    readyState = 'ready';
    resolveReady();
    log('info', 'OpenGTM API ready', { loadedFrom: loadedFrom });
    return;
  } catch (error) {
    attempts.push({ candidate: './src/application.js', error: message(error) });
    log('error', 'application module failed', { candidate: './src/application.js', err: message(error) });
  }

  try {
    const module = await import('./dist/application.js');
    const start = startOf(module);
    if (!start) throw new Error('the module does not export startApplication');
    process.env.OPENGTM_MODULE_SOURCE = './dist/application.js';
    applicationHandler = await start(server);
    loadedFrom = './dist/application.js';
    readyState = 'ready';
    resolveReady();
    log('info', 'OpenGTM API ready', { loadedFrom: loadedFrom });
    return;
  } catch (error) {
    attempts.push({ candidate: './dist/application.js', error: message(error) });
    log('error', 'application module failed', { candidate: './dist/application.js', err: message(error) });
  }

  startupError = 'no application module could be loaded: ' + JSON.stringify(attempts);
  readyState = 'failed';
  resolveReady();
  log('error', 'the OpenGTM API could not start', { attempts: attempts });
})();
