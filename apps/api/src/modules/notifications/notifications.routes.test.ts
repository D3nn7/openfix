import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import type { AppriseMessage, NotificationTransport } from './apprise.client';

class FakeTransport implements NotificationTransport {
  readonly sent: AppriseMessage[] = [];
  failWith: string | null = null;
  async send(message: AppriseMessage) {
    if (this.failWith) return { ok: false, message: this.failWith };
    this.sent.push(message);
    return { ok: true, message: 'Delivered' };
  }
  async health() {
    return { ok: true, message: 'Apprise reachable' };
  }
}

describe('notification routes and delivery', () => {
  let ctx: TestApp;
  let transport: FakeTransport;

  beforeEach(async () => {
    transport = new FakeTransport();
    ctx = await createTestApp({ deps: { transport } });
    await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const createTarget = async (events: string[] = ['finding.new']) =>
    (
      await call('POST', '/api/notification-targets', {
        name: 'Ops chat',
        urls: ['slack://token-a/token-b/token-c'],
        events,
      })
    ).json();

  it('lists the event catalog', async () => {
    const events = (await call('GET', '/api/notification-events')).json() as Array<{ id: string }>;
    expect(events.map((event) => event.id)).toContain('fix.pr_created');
  });

  it('never returns the secret urls', async () => {
    const target = await createTarget();
    expect(target.urlPreviews).toEqual(['slack://•••']);
    expect(JSON.stringify(target)).not.toContain('token-a');
    expect(JSON.stringify((await call('GET', '/api/notification-targets')).json())).not.toContain(
      'token-a',
    );
  });

  it('rejects malformed urls', async () => {
    const response = await call('POST', '/api/notification-targets', {
      name: 'bad',
      urls: ['not a url'],
      events: [],
    });
    expect(response.statusCode).toBe(400);
  });

  it('delivers only to targets subscribed to the event and logs the result', async () => {
    await createTarget(['finding.new']);
    await createTarget(['fix.failed']);
    await ctx.container.notifications.emit({
      event: 'fix.failed',
      run: {
        id: 'r1',
        resourceName: 'Shop',
        repoFullName: 'acme/shop',
        summary: null,
        prUrl: null,
      },
      error: 'boom',
    });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.urls).toEqual(['slack://token-a/token-b/token-c']);
    expect(transport.sent[0]?.body).toContain('boom');

    const log = (await call('GET', '/api/notifications/log')).json();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ event: 'fix.failed', status: 'sent' });
  });

  it('skips disabled targets and records failures', async () => {
    const target = await createTarget(['fix.failed']);
    transport.failWith = 'apprise down';
    const brief = { id: 'r', resourceName: 'S', repoFullName: 'a/b', summary: null, prUrl: null };
    await ctx.container.notifications.emit({ event: 'fix.failed', run: brief, error: 'x' });
    expect((await call('GET', '/api/notifications/log')).json()[0]).toMatchObject({
      status: 'failed',
      error: 'apprise down',
    });

    await call('PATCH', `/api/notification-targets/${target.id}`, { enabled: false });
    transport.failWith = null;
    await ctx.container.notifications.emit({ event: 'fix.failed', run: brief, error: 'x' });
    expect(transport.sent).toHaveLength(0);
  });

  it('sends a test message, updates urls and deletes the target', async () => {
    const target = await createTarget();
    expect((await call('POST', `/api/notification-targets/${target.id}/test`)).json().ok).toBe(
      true,
    );
    expect(transport.sent).toHaveLength(1);

    const updated = (
      await call('PATCH', `/api/notification-targets/${target.id}`, {
        urls: ['discord://id/token'],
      })
    ).json();
    expect(updated.urlPreviews).toEqual(['discord://•••']);

    expect((await call('DELETE', `/api/notification-targets/${target.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/notification-targets')).json()).toEqual([]);
    expect((await call('DELETE', `/api/notification-targets/${target.id}`)).statusCode).toBe(404);
  });

  it('adds and removes single urls without exposing the stored ones', async () => {
    const target = await createTarget();
    const added = (
      await call('PATCH', `/api/notification-targets/${target.id}`, {
        addUrls: ['mailto://user:pass@example.com'],
      })
    ).json();
    expect(added.urlPreviews).toEqual(['slack://•••', 'mailto://•••@example.com']);
    expect(JSON.stringify(added)).not.toContain('pass');

    const removed = (
      await call('PATCH', `/api/notification-targets/${target.id}`, { removeUrlIndexes: [0] })
    ).json();
    expect(removed.urlPreviews).toEqual(['mailto://•••@example.com']);

    const empty = await call('PATCH', `/api/notification-targets/${target.id}`, {
      removeUrlIndexes: [0],
    });
    expect(empty.statusCode).toBe(400);
    const unknown = await call('PATCH', `/api/notification-targets/${target.id}`, {
      removeUrlIndexes: [5],
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('tests raw urls before saving', async () => {
    const response = await call('POST', '/api/notification-targets/test', {
      urls: ['mailto://user:pass@example.com'],
    });
    expect(response.json()).toEqual({ ok: true, message: 'Delivered' });
  });
});
