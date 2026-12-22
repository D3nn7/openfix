import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../test/app';

let t: TestApp;

afterEach(async () => {
  await t.close();
});

async function loginStatuses(forwardedFor: (attempt: number) => string): Promise<number[]> {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 11; attempt += 1) {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': forwardedFor(attempt) },
      payload: { email: 'ghost@example.com', password: 'definitely-wrong' },
    });
    statuses.push(response.statusCode);
  }
  return statuses;
}

describe('login rate limit behind proxies', () => {
  it('ignores forged X-Forwarded-For entries', async () => {
    t = await createTestApp({ env: { TRUST_PROXY_HOPS: '1' } });
    const statuses = await loginStatuses((attempt) => `198.51.100.${attempt}, 203.0.113.9`);
    expect(statuses.at(-1)).toBe(429);
  });

  it('separates clients behind a second proxy', async () => {
    t = await createTestApp({ env: { TRUST_PROXY_HOPS: '2' } });
    const statuses = await loginStatuses((attempt) => `198.51.100.${attempt}, 10.0.0.2`);
    expect(statuses).not.toContain(429);
  });
});
