import { developerExportSchema, type AnalysisExport, type RunExport } from '@openfix/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import { summarize } from './export.service';

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe('developer mode', () => {
  let ctx: TestApp;

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'PUT', url: string, payload?: object) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload ? { payload } : {}),
    });

  it('is off by default and keeps every export closed', async () => {
    ctx = await createTestApp();
    await ctx.login();
    expect((await call('GET', '/api/settings/developer')).json()).toEqual({
      enabled: false,
      forcedByEnv: false,
      stored: false,
    });
    for (const url of [
      '/api/developer/export',
      `/api/runs/${UNKNOWN_ID}/export`,
      `/api/analyses/${UNKNOWN_ID}/export?format=md`,
    ]) {
      const response = await call('GET', url);
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('forbidden');
      expect(response.json().error.message).toContain('Developer mode is off');
    }
  });

  it('needs a login', async () => {
    ctx = await createTestApp();
    const response = await ctx.app.inject({ method: 'GET', url: '/api/developer/export' });
    expect(response.statusCode).toBe(401);
  });

  it('can be switched on in the settings and then exports an overview', async () => {
    ctx = await createTestApp();
    await ctx.login();
    const on = await call('PUT', '/api/settings/developer', { enabled: true });
    expect(on.json()).toEqual({ enabled: true, forcedByEnv: false, stored: true });

    const response = await call('GET', '/api/developer/export?days=7&limit=5');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['content-disposition']).toMatch(
      /^attachment; filename="openfix-export-\d{8}-\d{6}\.json"$/,
    );
    const bundle = developerExportSchema.parse(response.json());
    expect(bundle).toMatchObject({
      kind: 'openfix.export',
      redacted: true,
      range: { days: 7, limit: 5, events: true },
      runs: [],
      analyses: [],
    });

    expect((await call('GET', '/api/developer/export?days=0')).statusCode).toBe(400);
    expect((await call('GET', `/api/runs/${UNKNOWN_ID}/export`)).statusCode).toBe(404);
    expect((await call('GET', `/api/analyses/${UNKNOWN_ID}/export`)).statusCode).toBe(404);

    const off = await call('PUT', '/api/settings/developer', { enabled: false });
    expect(off.json().enabled).toBe(false);
    expect((await call('GET', '/api/developer/export')).statusCode).toBe(403);
  });

  it('can be forced on by the environment, whatever is stored', async () => {
    ctx = await createTestApp({ env: { OPENFIX_DEVELOPER_MODE: 'true' } });
    await ctx.login();
    expect((await call('GET', '/api/settings/developer')).json()).toEqual({
      enabled: true,
      forcedByEnv: true,
      stored: false,
    });
    const stored = await call('PUT', '/api/settings/developer', { enabled: false });
    expect(stored.json()).toEqual({ enabled: true, forcedByEnv: true, stored: false });
    expect((await call('GET', '/api/developer/export')).statusCode).toBe(200);
  });
});

describe('summarize', () => {
  const run = (
    status: string,
    steps: number,
    calls: number,
    errors: number,
    flags: string[],
  ): RunExport =>
    ({
      run: { status, usage: { inputTokens: 100, outputTokens: 20 } },
      diagnostics: {
        durationSeconds: 60,
        steps: { coordinator: steps },
        toolCalls: { total: calls, errors },
        flags: flags.map((code) => ({ code })),
      },
    }) as unknown as RunExport;

  it('adds up what a developer looks at first', () => {
    const analysis = (status: string, fixable: number, blocked: number): AnalysisExport =>
      ({
        analysis: { status, fixable, blocked },
        diagnostics: { flags: [{ code: 'no_transcript' }] },
      }) as unknown as AnalysisExport;
    const summary = summarize(
      [run('completed', 4, 10, 1, []), run('failed', 8, 10, 3, ['failed', 'tool_error_rate'])],
      [analysis('completed', 2, 1), analysis('failed', 0, 0)],
    );
    expect(summary.runs).toEqual({
      total: 2,
      byStatus: { completed: 1, failed: 1 },
      avgSteps: 6,
      avgDurationSeconds: 60,
      avgTokens: 120,
      toolErrorRate: 0.2,
      flags: { failed: 1, tool_error_rate: 1 },
    });
    expect(summary.analyses).toEqual({
      total: 2,
      byStatus: { completed: 1, failed: 1 },
      fixable: 2,
      blocked: 1,
      flags: { no_transcript: 2 },
    });
  });

  it('has no averages without data', () => {
    expect(summarize([], []).runs).toMatchObject({
      total: 0,
      avgSteps: null,
      avgDurationSeconds: null,
      toolErrorRate: null,
    });
  });
});
