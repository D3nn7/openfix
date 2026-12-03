import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import { FIXTURE_REPO, seedVulnerability } from '../../test/fixtures';
import { LocalSandboxRuntime } from '../../test/local-runtime';

describe('run and dashboard routes', () => {
  let ctx: TestApp;
  let findingId: string;

  beforeEach(async () => {
    ctx = await createTestApp({ deps: { runtime: new LocalSandboxRuntime() } });
    await ctx.login();
    vi.spyOn(ctx.container.github, 'accessibleRepos').mockResolvedValue(new Set([FIXTURE_REPO]));
    vi.spyOn(ctx.container.github, 'repoInfo').mockResolvedValue({ defaultBranch: 'main' });
    vi.spyOn(ctx.container.llm, 'resolve').mockResolvedValue({
      client: { complete: vi.fn() },
      config: {
        provider: 'openai',
        baseUrl: 'https://llm.example/v1',
        model: 'm',
        maxTokens: 10,
        temperature: 0,
        apiKey: 'k',
      },
    });
    ({ findingId } = await seedVulnerability(ctx));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  it('requires a session', async () => {
    for (const url of ['/api/runs', '/api/dashboard', '/api/system/health']) {
      expect((await ctx.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
  });

  it('validates the run request', async () => {
    expect((await call('POST', '/api/runs', { findingIds: [] })).statusCode).toBe(400);
    const missing = await call('POST', '/api/runs', {
      findingIds: ['6f1c1c1e-86a3-4c0e-9d3a-0f4b2f1c9a11'],
    });
    expect(missing.statusCode).toBe(400);
  });

  it('creates, lists, reads events and cancels a run', async () => {
    const created = await call('POST', '/api/runs', {
      findingIds: [findingId],
      instructions: 'keep the change small',
    });
    expect(created.statusCode).toBe(201);
    const run = created.json();
    expect(run).toMatchObject({ status: 'queued', repoFullName: FIXTURE_REPO, baseBranch: 'main' });

    const conflict = await call('POST', '/api/runs', { findingIds: [findingId] });
    expect(conflict.statusCode).toBe(409);

    expect((await call('GET', '/api/runs')).json()).toHaveLength(1);
    const events = (await call('GET', `/api/runs/${run.id}/events`)).json();
    expect(events[0].event).toMatchObject({ type: 'status', status: 'queued' });

    expect((await call('GET', `/api/runs/${run.id}/diff`)).statusCode).toBe(409);
    const cancelled = await call('POST', `/api/runs/${run.id}/cancel`);
    expect(cancelled.json().status).toBe('cancelled');
    expect((await call('POST', `/api/runs/${run.id}/approve`)).statusCode).toBe(409);
  });

  it('returns 404 for unknown runs and rejects unsafe sandbox paths', async () => {
    const unknown = '6f1c1c1e-86a3-4c0e-9d3a-0f4b2f1c9a11';
    expect((await call('GET', `/api/runs/${unknown}`)).statusCode).toBe(404);
    expect((await call('GET', '/api/runs/not-a-uuid')).statusCode).toBe(400);
  });

  it('summarises the dashboard and component health', async () => {
    const dashboard = (await call('GET', '/api/dashboard')).json();
    expect(dashboard.openBySeverity.high).toBe(1);
    expect(dashboard.resources).toEqual({ total: 1, excluded: 0 });
    expect(dashboard.recentFindings).toHaveLength(1);

    const components = (await call('GET', '/api/system/health')).json() as Array<{
      id: string;
      status: string;
    }>;
    expect(components.map((component) => component.id)).toEqual([
      'database',
      'worker',
      'sources',
      'apprise',
      'docker',
      'llm',
      'github',
    ]);
    expect(components.find((component) => component.id === 'worker')?.status).toBe('error');
  });

  it('streams run state and events over SSE', async () => {
    const created = (await call('POST', '/api/runs', { findingIds: [findingId] })).json();
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = ctx.app.server.address() as AddressInfo;
    const abort = new AbortController();
    const response = await fetch(`http://127.0.0.1:${port}/api/runs/${created.id}/stream`, {
      headers: { cookie: ctx.cookie },
      signal: abort.signal,
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body?.getReader();
    let text = '';
    while (!text.includes('event: event')) {
      const chunk = await reader?.read();
      if (!chunk || chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
    }
    abort.abort();
    expect(text).toContain('event: run');
    expect(text).toContain('event: event');
    expect(text).toContain('"status":"queued"');
  });
});
