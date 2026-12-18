import { DEFAULT_SYSTEM_PROMPT } from '@openfix/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';

describe('settings routes', () => {
  let ctx: TestApp;

  beforeEach(async () => {
    ctx = await createTestApp();
    await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  it('returns defaults for a fresh install', async () => {
    expect((await call('GET', '/api/settings/schedule')).json()).toEqual({
      healthIntervalMinutes: 15,
      securityIntervalMinutes: 1440,
    });
    expect((await call('GET', '/api/settings/autofix')).json()).toMatchObject({ enabled: false });
    expect((await call('GET', '/api/settings/fix')).json()).toMatchObject({ createPr: true });
    expect((await call('GET', '/api/settings/prompt')).json()).toEqual({
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
    });
    const llm = await call('GET', '/api/settings/llm');
    expect(llm.statusCode).toBe(200);
    expect(llm.json()).toMatchObject({ provider: 'anthropic', hasApiKey: false });
  });

  it('stores the llm key encrypted and never returns it', async () => {
    const saved = await call('PUT', '/api/settings/llm', {
      provider: 'openai',
      baseUrl: 'https://llm.example.com/v1/',
      model: 'gpt-x',
      maxTokens: 4096,
      temperature: 0.1,
      apiKey: 'sk-secret',
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({
      provider: 'openai',
      baseUrl: 'https://llm.example.com/v1',
      model: 'gpt-x',
      maxTokens: 4096,
      temperature: 0.1,
      hasApiKey: true,
    });
    expect(JSON.stringify((await call('GET', '/api/settings/llm')).json())).not.toContain(
      'sk-secret',
    );

    const kept = await call('PUT', '/api/settings/llm', {
      provider: 'openai',
      baseUrl: 'https://llm.example.com/v1',
      model: 'gpt-y',
      maxTokens: 4096,
      temperature: 0.1,
    });
    expect(kept.json()).toMatchObject({ model: 'gpt-y', hasApiKey: true });
  });

  it('validates settings', async () => {
    expect(
      (
        await call('PUT', '/api/settings/schedule', {
          healthIntervalMinutes: 0,
          securityIntervalMinutes: 5,
        })
      ).statusCode,
    ).toBe(400);
    expect((await call('PUT', '/api/settings/prompt', { systemPrompt: 'short' })).statusCode).toBe(
      400,
    );
  });

  it('persists schedule, autofix and prompt', async () => {
    await call('PUT', '/api/settings/schedule', {
      healthIntervalMinutes: 5,
      securityIntervalMinutes: 720,
    });
    expect((await call('GET', '/api/settings/schedule')).json().healthIntervalMinutes).toBe(5);
    const autofix = {
      enabled: true,
      minSeverity: 'critical',
      maxConcurrentRuns: 2,
      maxRunsPerDay: 10,
    };
    expect((await call('PUT', '/api/settings/autofix', autofix)).json()).toEqual(autofix);
    const prompt = 'Fix things carefully and keep changes minimal at all times.';
    await call('PUT', '/api/settings/prompt', { systemPrompt: prompt });
    expect((await call('GET', '/api/settings/prompt')).json().systemPrompt).toBe(prompt);
  });
});
