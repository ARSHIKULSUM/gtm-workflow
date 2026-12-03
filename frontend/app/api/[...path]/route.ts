import { NextRequest } from 'next/server';

/**
 * Runtime proxy from the public frontend service to the internal backend
 * service.
 *
 * The browser only ever talks to this app's own origin ("/api/..."), and this
 * handler forwards those calls to the backend service over the service
 * binding declared in vercel.json. The binding injects BACKEND_URL into this
 * service at runtime - it is deliberately not read at build time, because
 * service bindings are only resolved inside a function while it handles a
 * request, never during a build and never in middleware.
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Headers that must not be forwarded: hop-by-hop headers and body framing. */
const SKIPPED_HEADERS = new Set([
  'accept-encoding',
  'connection',
  'content-encoding',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function backendBaseUrl(): string {
  // 1. Vercel service binding: the internal URL of the "backend" service.
  const bound = process.env.BACKEND_URL;
  if (bound && bound.trim()) return bound.trim().replace(/\/+$/, '');
  // 2. Local development: the backend runs as a separate process.
  const local = process.env.API_PROXY_TARGET;
  if (local && local.trim()) return local.trim().replace(/\/+$/, '');
  throw new Error(
    'No backend URL configured. BACKEND_URL is injected by the Vercel service binding; ' +
      'for local development set API_PROXY_TARGET (see frontend/.env.example).',
  );
}

function backendUrl(request: NextRequest): URL {
  const base = backendBaseUrl();
  // The backend registers every route under "/api", and the public path keeps
  // that prefix, so the path is forwarded unchanged.
  const path = request.nextUrl.pathname.replace(/^\/+/, '');
  return new URL(path + request.nextUrl.search, base);
}

async function proxy(request: NextRequest): Promise<Response> {
  let target: URL;
  try {
    target = backendUrl(request);
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Backend service is not configured', detail: String(error) }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!SKIPPED_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });

  const method = request.method;
  const body = method === 'GET' || method === 'HEAD' ? undefined : await request.arrayBuffer();

  let upstream: Response;
  try {
    upstream = await fetch(target, { method, headers, body, redirect: 'manual' });
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Backend service unreachable', detail: String(error) }),
      { status: 502, headers: { 'content-type': 'application/json' } },
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIPPED_HEADERS.has(key.toLowerCase())) responseHeaders.set(key, value);
  });

  const nullBody = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;

  // Operational headers: which commit is running, and where the backend URL
  // came from. They make a deployed version identifiable from the outside,
  // without a dashboard login.
  // What this service received, without the values themselves: the two
  // services are separate functions, and a variable can reach one of them
  // and not the other.
  const presence = (value: string | undefined): string =>
    value === undefined ? 'absent' : value.trim() === '' ? 'empty' : 'present';
  responseHeaders.set('x-opengtm-frontend-env', process.env.VERCEL_ENV ?? 'absent');
  responseHeaders.set('x-opengtm-frontend-sync', presence(process.env.DATABASE_SYNC_URL));
  responseHeaders.set('x-opengtm-commit', process.env.VERCEL_GIT_COMMIT_SHA ?? 'local');
  responseHeaders.set(
    'x-opengtm-backend-source',
    process.env.BACKEND_URL ? 'binding' : process.env.API_PROXY_TARGET ? 'local' : 'none',
  );

  return new Response(nullBody ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
