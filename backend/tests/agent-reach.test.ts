import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResearchTarget } from '../src/integrations/research/types.js';

const WORKER = fileURLToPath(new URL('../scripts/agent-reach-worker.mjs', import.meta.url));

const TARGET: ResearchTarget = {
  companyName: 'Example Software',
  industry: 'software',
  domain: 'example.com',
  website: 'https://example.com',
  contactName: 'Ada Example',
  contactTitle: 'VP Sales',
  contactLocation: 'Berlin, Germany',
  companyLocation: 'Berlin, Germany',
};

function envelope(items: unknown[], ok = true, backend = 'fake'): string {
  return JSON.stringify({
    schema_version: 1,
    ok,
    channel: 'linkedin',
    action: 'jobs',
    backend,
    items,
    meta: null,
    error: ok ? null : { code: 'NEED_LOGIN', message: 'log in first' },
  });
}

/** A fetch that answers every call with the given envelopes. */
function stubFetch(bodies: string[]): ReturnType<typeof vi.fn> {
  let call = 0;
  const mock = vi.fn(async () => {
    const body = bodies[Math.min(call, bodies.length - 1)];
    call += 1;
    return {
      ok: true,
      status: 200,
      text: async () => body,
    };
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('the Agent Reach provider', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('stays off until the operator turns it on', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'false');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();

    expect(provider.configured).toBe(false);
    expect(await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false })).toEqual([]);
  });

  it('reports the channels and the limits', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'linkedin,youtube,nosuchchannel');
    vi.stubEnv('AGENT_REACH_MAX_REQUESTS_PER_RUN', '3');
    const { agentReachStatus } = await import('../src/integrations/agent-reach/index.js');
    const status = agentReachStatus();

    expect(status.configured).toBe(true);
    expect(status.enabledChannels).toEqual(['linkedin', 'youtube']);
    // A channel this build does not know is reported, not silently dropped.
    expect(status.unknownChannels).toEqual(['nosuchchannel']);
    expect(status.limits.maxRequestsPerRun).toBe(3);
    expect(status.channels.map((channel) => channel.sourceType)).toEqual(['job', 'web']);
  });

  it('turns a job posting into a source', async () => {
    const { agentReachPlan, toSource } = await import('../src/integrations/agent-reach/provider.js');
    const plan = agentReachPlan('linkedin');
    expect(plan).not.toBeNull();

    const source = toSource(
      {
        title: 'Head of Sales',
        url: 'https://www.linkedin.com/jobs/view/123',
        company: 'Example Software GmbH',
        description: 'Lead the sales team of Example Software.',
        postedAt: '2026-11-01T10:00:00Z',
      },
      plan!,
      TARGET,
    );

    expect(source).not.toBeNull();
    expect(source!.sourceType).toBe('job');
    expect(source!.provider).toBe('agent_reach');
    expect(source!.title).toBe('Head of Sales');
    expect(source!.url).toBe('https://www.linkedin.com/jobs/view/123');
    expect(source!.publishedAt).toBe('2026-11-01T10:00:00.000Z');
    expect(source!.isPersonLevel).toBe(false);
  });

  it('keeps a posting whose company and date sit in the raw row', async () => {
    const { agentReachPlan, toSource } = await import('../src/integrations/agent-reach/provider.js');
    const plan = agentReachPlan('linkedin')!;

    // The session route maps a posting onto the same few fields and keeps
    // the upstream row under raw: the company and the date are only there.
    const source = toSource(
      {
        title: 'Head of Sales',
        url: 'https://www.linkedin.com/jobs/view/77',
        author: null,
        published_at: null,
        text: null,
        raw: { title: 'Head of Sales', company: 'Example Software', listed: '2026-11-01' },
      },
      plan,
      TARGET,
    );

    expect(source).not.toBeNull();
    // The company in the raw row is the company that was searched.
    expect(source!.publishedAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('drops a posting that belongs to another company', async () => {
    const { agentReachPlan, toSource } = await import('../src/integrations/agent-reach/provider.js');
    const plan = agentReachPlan('linkedin')!;

    // A posting of another company would become a false hiring signal.
    const source = toSource(
      {
        title: 'Head of Sales',
        url: 'https://www.linkedin.com/jobs/view/999',
        company: 'Completely Different Ltd',
      },
      plan,
      TARGET,
    );
    expect(source).toBeNull();
  });

  it('keeps a posting that names the company when no company is reported', async () => {
    const { agentReachPlan, toSource } = await import('../src/integrations/agent-reach/provider.js');
    const plan = agentReachPlan('linkedin')!;

    const kept = toSource(
      {
        title: 'Head of Sales at Example Software',
        url: 'https://www.linkedin.com/jobs/view/321',
      },
      plan,
      TARGET,
    );
    expect(kept).not.toBeNull();

    const dropped = toSource(
      { title: 'Head of Sales', url: 'https://www.linkedin.com/jobs/view/322' },
      plan,
      TARGET,
    );
    expect(dropped).toBeNull();
  });

  it('drops an item without a link, because evidence that cannot be opened cannot be checked', async () => {
    const { agentReachPlan, toSource } = await import('../src/integrations/agent-reach/provider.js');
    const plan = agentReachPlan('linkedin')!;
    expect(toSource({ title: 'Head of Sales', company: 'Example Software' }, plan, TARGET)).toBeNull();
  });

  it('collects the items of the worker', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'linkedin');
    const fetchMock = stubFetch([
      envelope([
        {
          title: 'Head of Sales',
          url: 'https://www.linkedin.com/jobs/view/1',
          company: 'Example Software',
        },
        {
          title: 'Revenue Operations Manager',
          url: 'https://www.linkedin.com/jobs/view/2',
          company: 'Example Software',
        },
      ]),
    ]);

    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();
    const sources = await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false });

    expect(sources).toHaveLength(2);
    expect(sources.every((source) => source.provider === 'agent_reach')).toBe(true);
    // The command is written the way the command line expects it.
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(body.channel).toBe('linkedin');
    expect(body.action).toBe('jobs');
    expect(body.args[0]).toBe('Example Software');
    expect(body.args).toContain('--location');
  });

  it('survives a channel that could not answer', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'linkedin');
    stubFetch([envelope([], false)]);

    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();
    const sources = await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false });

    // A missing login is reported by the tool, and it never breaks the run.
    expect(sources).toEqual([]);
  });

  it('falls back to the public route when the session route needs a login', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'linkedin');
    const fetchMock = stubFetch([
      envelope([], false),
      envelope(
        [
          {
            title: 'Head of Sales at Example Software',
            url: 'https://www.linkedin.com/jobs/view/55',
          },
        ],
        true,
        'public-web',
      ),
    ]);

    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();
    const sources = await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false });

    // The channel answered anyway, so the run keeps its signal.
    expect(sources).toHaveLength(1);
    // An item read over a public route was never behind an account.
    expect(sources[0]!.provider).toBe('agent_reach_public');
    // The second call asked for the public route.
    const second = JSON.parse(String(fetchMock.mock.calls[1]![1].body));
    expect(second.args).toContain('--backend');
    expect(second.args).toContain('public-web');
  });

  it('does not fall back for a channel that has no public route', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'youtube');
    const fetchMock = stubFetch([envelope([], false)]);

    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();
    const sources = await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false });

    expect(sources).toEqual([]);
    // Only the one attempt: there is no public route to try.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops at the request limit of the run', async () => {
    vi.stubEnv('AGENT_REACH_ENABLED', 'true');
    vi.stubEnv('AGENT_REACH_URL', 'http://127.0.0.1:8787');
    vi.stubEnv('AGENT_REACH_CHANNELS', 'linkedin,youtube,reddit');
    vi.stubEnv('AGENT_REACH_MAX_REQUESTS_PER_RUN', '2');
    const fetchMock = stubFetch([envelope([])]);

    const { AgentReachResearchProvider } = await import('../src/integrations/agent-reach/provider.js');
    const provider = new AgentReachResearchProvider();
    await provider.collect(TARGET, { maxItems: 10, maxPages: 2, includePerson: false });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('the Agent Reach worker', () => {
  let worker: ChildProcess | null = null;
  let binary: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengtm-reach-'));
    binary = path.join(dir, 'agent-reach');
    // A stand-in for the real tool: it answers with the envelope of Agent
    // Reach and nothing else. No newline is needed, the worker reads the
    // whole output.
    const script = [
      '#!/bin/sh',
      'if [ "$1" = "version" ]; then',
      '  printf ' + String.fromCharCode(39) + '{"ok":true,"version":"9.9.9","items":[]}' + String.fromCharCode(39),
      '  exit 0',
      'fi',
      'printf ' + String.fromCharCode(39) +
        '{"schema_version":1,"ok":true,"channel":"%s","action":"%s","backend":"fake",' +
        '"items":[{"title":"Head of Sales","url":"https://www.linkedin.com/jobs/view/1"}],' +
        '"meta":null,"error":null}' +
        String.fromCharCode(39) +
        ' "$1" "$2"',
      '',
    ].join('\n');
    fs.writeFileSync(binary, script, { mode: 0o755 });
  });

  afterEach(() => {
    if (worker) {
      worker.kill('SIGKILL');
      worker = null;
    }
  });

  it('passes the envelope of Agent Reach on', async () => {
    worker = spawn(process.execPath, [WORKER], {
      env: {
        ...process.env,
        AGENT_REACH_BIN: binary,
        AGENT_REACH_WORKER_HOST: '127.0.0.1',
        AGENT_REACH_WORKER_PORT: '0',
        AGENT_REACH_WORKER_TOKEN: 'test-token',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const url = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('the worker did not start: ' + output)), 15000);
      worker!.stdout!.on('data', (chunk) => {
        output += String(chunk);
        const match = output.match(/listening on (http:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]!);
        }
      });
      worker!.on('error', reject);
    });

    const res = await fetch(url + '/reach', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: JSON.stringify({ channel: 'linkedin', action: 'jobs', args: ['Example Software'] }),
    });
    const payload = (await res.json()) as { ok: boolean; items: { title: string }[] };

    expect(res.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.items[0]!.title).toBe('Head of Sales');
  }, 30000);

  it('refuses a request without the token', async () => {
    worker = spawn(process.execPath, [WORKER], {
      env: {
        ...process.env,
        AGENT_REACH_BIN: binary,
        AGENT_REACH_WORKER_HOST: '127.0.0.1',
        AGENT_REACH_WORKER_PORT: '0',
        AGENT_REACH_WORKER_TOKEN: 'test-token',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const url = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('the worker did not start: ' + output)), 15000);
      worker!.stdout!.on('data', (chunk) => {
        output += String(chunk);
        const match = output.match(/listening on (http:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]!);
        }
      });
      worker!.on('error', reject);
    });

    // The worker stands in for a logged in session, so it is not an open door.
    const res = await fetch(url + '/reach', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'linkedin', action: 'jobs', args: [] }),
    });
    expect(res.status).toBe(401);
  }, 30000);
});
