import { createServer } from 'node:http';
import Fastify from 'fastify';

/**
 * DIAGNOSTIC ENTRYPOINT - temporary.
 *
 * The function must be invocable on its own: a server that only answers, with
 * no application, no database and no migrations. If this answers, the platform
 * can invoke the function and the failure is inside the application load; if
 * it does not answer, the platform never gets to run the module.
 */
const app = Fastify({ logger: false });
void app;

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      ok: true,
      node: process.version,
      commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      port: process.env.PORT ?? null,
    }),
  );
});

server.listen(Number(process.env.PORT) || 3000, '0.0.0.0');
