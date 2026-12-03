#!/usr/bin/env node
/**
 * The bridge between the OpenGTM backend and Agent Reach.
 *
 * Agent Reach is a command line tool that drives a real browser and uses the
 * sessions of the person who logged in. It cannot run inside a serverless
 * function, so it runs here, on a machine the operator controls, and the
 * backend talks to it over HTTP.
 *
 * The worker is deliberately small:
 *
 * - it runs one command at a time, because the browser behind Agent Reach is
 *   shared and a second command would have to wait for it anyway;
 * - it binds to the loopback address unless the operator says otherwise,
 *   because it stands in for a logged in session;
 * - it never invents an answer: the envelope of Agent Reach is passed on
 *   unchanged, including the error codes that say a login is missing.
 *
 * Usage:
 *   node backend/scripts/agent-reach-worker.mjs
 *   AGENT_REACH_WORKER_PORT=8787 node backend/scripts/agent-reach-worker.mjs
 *   AGENT_REACH_WORKER_HOST=0.0.0.0 AGENT_REACH_WORKER_ALLOW_REMOTE=true ...
 *
 * The backend needs two variables:
 *   AGENT_REACH_ENABLED=true
 *   AGENT_REACH_URL=http://<address of this worker>
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const HOST = (process.env.AGENT_REACH_WORKER_HOST || '127.0.0.1').trim();
const PORT = Number(process.env.AGENT_REACH_WORKER_PORT || 8787);
const BIN = (process.env.AGENT_REACH_BIN || 'agent-reach').trim();
const TIMEOUT_SECONDS = Number(process.env.AGENT_REACH_WORKER_TIMEOUT || 120);
const ALLOW_REMOTE = (process.env.AGENT_REACH_WORKER_ALLOW_REMOTE || 'false').toLowerCase() === 'true';

/**
 * The token every request has to carry.
 *
 * The worker stands in for a logged in session, so it must never be an open
 * door: anyone who reaches it can drive the browser of the operator. When no
 * token is given, one is made at startup and printed, and the backend needs
 * the same one.
 */
const TOKEN = (process.env.AGENT_REACH_WORKER_TOKEN || '').trim() || randomBytes(24).toString('hex');

let requests = 0;
let lastError = null;
let version = null;
let channels = [];

/** One command at a time: the browser behind Agent Reach is shared. */
let queue = Promise.resolve();

function enqueue(work) {
  const next = queue.then(work, work);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function runCommand(args, timeoutSeconds) {
  return new Promise((resolve) => {
    const child = spawn(BIN, args, { env: process.env });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: null, stdout, stderr: stderr + '\nThe command took longer than ' + timeoutSeconds + 's.' });
    }, Math.max(1, timeoutSeconds) * 1000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish({ code: null, stdout, stderr: stderr + '\n' + String(error) });
    });
    child.on('close', (code) => {
      finish({ code, stdout, stderr });
    });
  });
}

/**
 * The envelope of Agent Reach.
 *
 * Every command prints one JSON object. A line that does not parse is
 * skipped, so a warning on the output does not swallow the answer.
 */
function parseEnvelope(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Fall through to the line by line reading.
  }
  const lines = text.split('\n').reverse();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Keep looking.
    }
  }
  return null;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) {
        reject(new Error('the request body is too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('the request body is not JSON'));
      }
    });
    request.on('error', reject);
  });
}

/** True when the request carries the token of the worker. */
function authorized(request) {
  const header = request.headers.authorization || '';
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return given.length > 0 && given === TOKEN;
}

function send(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  response.end(body);
}

/** Run one channel action and answer with the envelope of Agent Reach. */
async function handleReach(body, response) {
  const channel = typeof body.channel === 'string' ? body.channel.trim() : '';
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!channel || !action) {
    send(response, 400, {
      ok: false,
      error: { code: 'BAD_INPUT', message: 'channel and action are required' },
    });
    return;
  }
  const args = Array.isArray(body.args) ? body.args.map((value) => String(value)) : [];
  const timeoutSeconds = Number(body.timeoutSeconds) > 0 ? Number(body.timeoutSeconds) : TIMEOUT_SECONDS;

  requests += 1;
  const result = await enqueue(() => runCommand([channel, action, ...args], timeoutSeconds));
  const envelope = parseEnvelope(result.stdout);
  if (envelope) {
    send(response, 200, envelope);
    return;
  }
  // The command did not answer with an envelope. Say so in the same shape, so
  // the caller can read the code instead of guessing.
  lastError = 'no envelope from ' + channel + '/' + action + ': ' + String(result.stderr || '').slice(0, 300);
  send(response, 200, {
    schema_version: 1,
    ok: false,
    channel,
    action,
    backend: null,
    items: [],
    meta: null,
    error: {
      code: 'NO_ENVELOPE',
      message: 'the command did not answer with a result',
      hint: String(result.stderr || result.stdout || '').slice(0, 300),
    },
  });
}

const server = createServer(async (request, response) => {
  try {
    if (!authorized(request)) {
      send(response, 401, {
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'the request did not carry the token of this worker',
          hint: 'Send "Authorization: Bearer <token>" and set AGENT_REACH_TOKEN in the backend.',
        },
      });
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      send(response, 200, { ok: true, version, channels, requests, lastError });
      return;
    }
    if (request.method === 'GET' && request.url === '/channels') {
      const result = await enqueue(() => runCommand(['channels'], 30));
      const envelope = parseEnvelope(result.stdout);
      channels = Array.isArray(envelope?.items) ? envelope.items.map((item) => String(item?.name ?? item)).filter(Boolean) : [];
      send(response, 200, { ok: true, channels });
      return;
    }
    if (request.method === 'POST' && request.url === '/reach') {
      let body;
      try {
        body = await readBody(request);
      } catch (error) {
        send(response, 400, { ok: false, error: { code: 'BAD_INPUT', message: String(error.message ?? error) } });
        return;
      }
      await handleReach(body, response);
      return;
    }
    send(response, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'unknown path' } });
  } catch (error) {
    lastError = String(error instanceof Error ? error.message : error);
    send(response, 500, { ok: false, error: { code: 'WORKER_ERROR', message: lastError } });
  }
});

if (!ALLOW_REMOTE && HOST !== '127.0.0.1' && HOST !== 'localhost') {
  process.stderr.write(
    'Refusing to bind to ' + HOST + ': this worker stands in for a logged in session. ' +
    'Set AGENT_REACH_WORKER_ALLOW_REMOTE=true when that is what you want.\n',
  );
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  // The port that was actually bound, which is the one to use when the port
  // was left to the system.
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  const shown = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  process.stdout.write(
    'Agent Reach worker listening on http://' + shown + ':' + port + '\n' +
    'Set these in the backend:\n' +
    '  AGENT_REACH_ENABLED=true\n' +
    '  AGENT_REACH_URL=http://' + shown + ':' + port + '\n' +
    '  AGENT_REACH_TOKEN=' + TOKEN + '\n',
  );
});

// The version is asked for once, so the status endpoint can report it without
// running a command every time.
enqueue(async () => {
  const result = await runCommand(['version'], 20);
  const envelope = parseEnvelope(result.stdout);
  // The version is reported under "result" by the tool itself.
  version =
    (envelope && (envelope.version ?? envelope.result?.version ?? envelope.meta?.version)) || null;
  if (!version) {
    const text = String(result.stdout || '').trim().split('\n')[0] || null;
    version = text;
  }
});
