import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ENTRYPOINT = fileURLToPath(new URL('../index.cjs', import.meta.url));

/**
 * A copy of the entrypoint with an application of our own.
 *
 * The entrypoint loads the application from "./src/application.js" or
 * "./dist/application.js", so a copy with a small module of its own is enough
 * to drive it: no build, no database, no network.
 */
function stageApp(body: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengtm-gate-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist', 'application.js'), body);
  fs.copyFileSync(ENTRYPOINT, path.join(dir, 'index.cjs'));
  return dir;
}

function spawnEntrypoint(dir: string, port: number, startWaitMs: number): ChildProcess {
  return spawn(process.execPath, [path.join(dir, 'index.cjs')], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      OPENGTM_START_WAIT_MS: String(startWaitMs),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Wait until the port accepts connections.
 *
 * A plain socket is used on purpose: asking the server with a request would
 * consume the very request these tests are about, because the first one is
 * held until the application is ready.
 */
async function waitForPort(port: number): Promise<void> {
  const started = Date.now();
  for (;;) {
    if (Date.now() - started > 10000) throw new Error('the entrypoint did not start');
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('error', () => resolve(false));
    });
    if (open) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let child: ChildProcess | null = null;

afterEach(() => {
  if (child) {
    child.kill('SIGKILL');
    child = null;
  }
});

describe('the entrypoint gate', () => {
  it('holds a request until the application is ready', async () => {
    const dir = stageApp(
      [
        'export async function startApplication() {',
        "  await new Promise((resolve) => setTimeout(resolve, 1500));",
        "  return (request, response) => {",
        "    response.writeHead(200, { 'content-type': 'application/json' });",
        "    response.end(JSON.stringify({ ready: true }));",
        '  };',
        '}',
      ].join('\n'),
    );
    const port = 38001 + Math.floor(Math.random() * 4000);
    child = spawnEntrypoint(dir, port, 20000);
    await waitForPort(port);

    // The request arrives while the application is still loading.
    const started = Date.now();
    const res = await fetch('http://127.0.0.1:' + port + '/api/health');
    const elapsed = Date.now() - started;
    const body = (await res.json()) as { ready: boolean };

    // The answer is the one of the application, not the "still starting" one.
    expect(res.status).toBe(200);
    expect(body.ready).toBe(true);
    expect(elapsed).toBeGreaterThan(1200);
  }, 30000);

  it('answers a request that arrives after the application is ready straight away', async () => {
    const dir = stageApp(
      [
        'export async function startApplication() {',
        '  return (request, response) => {',
        "    response.writeHead(200, { 'content-type': 'application/json' });",
        "    response.end(JSON.stringify({ ready: true }));",
        '  };',
        '}',
      ].join('\n'),
    );
    const port = 42001 + Math.floor(Math.random() * 4000);
    child = spawnEntrypoint(dir, port, 20000);
    await waitForPort(port);

    const started = Date.now();
    const res = await fetch('http://127.0.0.1:' + port + '/api/health');
    const elapsed = Date.now() - started;

    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(1500);
  }, 30000);

  it('answers with 503 when the application does not become ready in time', async () => {
    const dir = stageApp(
      [
        'export async function startApplication() {',
        '  await new Promise(() => {});',
        '  return () => {};',
        '}',
      ].join('\n'),
    );
    const port = 46001 + Math.floor(Math.random() * 4000);
    child = spawnEntrypoint(dir, port, 800);
    await waitForPort(port);

    const res = await fetch('http://127.0.0.1:' + port + '/api/health');
    const body = (await res.json()) as { error: string };

    expect(res.status).toBe(503);
    expect(body.error).toContain('still starting');
  }, 30000);
});
