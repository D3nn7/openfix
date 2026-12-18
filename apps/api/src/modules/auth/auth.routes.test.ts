import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_ADMIN, type TestApp } from '../../test/app';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('setup and auth', () => {
  it('protects API routes before login', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/settings/schedule' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('unauthorized');
  });

  it('reports a fresh install', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/setup/status' });
    expect(response.json()).toMatchObject({ hasAdmin: false, completed: false });
  });

  it('creates the first admin once and logs in', async () => {
    const first = await t.app.inject({
      method: 'POST',
      url: '/api/setup/admin',
      payload: TEST_ADMIN,
    });
    expect(first.statusCode).toBe(201);
    const cookieHeader = first.headers['set-cookie'];
    expect(String(cookieHeader)).toContain('HttpOnly');
    expect(String(cookieHeader)).toContain('SameSite=Lax');

    const second = await t.app.inject({
      method: 'POST',
      url: '/api/setup/admin',
      payload: { email: 'other@example.com', password: 'another-long-password' },
    });
    expect(second.statusCode).toBe(409);
  });

  it('rejects weak passwords and invalid emails', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'nope', password: '' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('rejects wrong credentials without leaking which part failed', async () => {
    const wrongPassword = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: TEST_ADMIN.email, password: 'definitely-wrong' },
    });
    const unknownUser = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ghost@example.com', password: 'definitely-wrong' },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.json()).toEqual(wrongPassword.json());
  });

  it('serves the session after login and ends it on logout', async () => {
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: TEST_ADMIN,
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']).split(';')[0] ?? '';

    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.json().email).toBe(TEST_ADMIN.email);

    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    const after = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('blocks cross-origin writes', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://evil.example' },
      payload: TEST_ADMIN,
    });
    expect(response.statusCode).toBe(403);
  });

  it('requires a source before the setup can complete', async () => {
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: TEST_ADMIN,
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0] ?? '';
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/setup/complete',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(400);
  });
});
