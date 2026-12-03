import { describe, expect, it } from 'vitest';
import { createFakeFetch, status } from '../../test/fake-fetch';
import { AppriseClient } from './apprise.client';

const message = {
  urls: ['slack://a/b/c', 'discord://id/token'],
  title: 'Title',
  body: 'Body',
  type: 'warning' as const,
};

describe('AppriseClient', () => {
  it('posts one stateless notification with comma-joined urls', async () => {
    const fake = createFakeFetch({ 'POST /notify': { success: true } });
    const result = await new AppriseClient('http://apprise:8000/', fake.fetch).send(message);
    expect(result).toEqual({ ok: true, message: 'Delivered' });
    expect(fake.requests[0]).toMatchObject({
      url: 'http://apprise:8000/notify',
      method: 'POST',
      body: {
        urls: 'slack://a/b/c,discord://id/token',
        title: 'Title',
        body: 'Body',
        type: 'warning',
        format: 'text',
      },
    });
  });

  it('explains delivery failures', async () => {
    const fake = createFakeFetch({ 'POST /notify': status(424, { error: 'bad token' }) });
    const result = await new AppriseClient('http://apprise:8000', fake.fetch).send(message);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('could not deliver');
  });

  it('reports an unreachable service in plain words', async () => {
    const unreachable = async (): Promise<Response> => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
      });
    };
    const client = new AppriseClient('http://apprise:8000', unreachable);
    expect(await client.health()).toEqual({
      ok: false,
      message: 'Apprise is not reachable at http://apprise:8000',
    });
    expect((await client.send(message)).message).toContain('not reachable');
  });

  it('checks the status endpoint', async () => {
    const fake = createFakeFetch({ 'GET /status': 'OK' });
    expect((await new AppriseClient('http://apprise:8000', fake.fetch).health()).ok).toBe(true);
  });
});
