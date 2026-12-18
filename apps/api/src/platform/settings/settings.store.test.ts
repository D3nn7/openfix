import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTestDatabase, createTestSecretBox } from '../../test/db';
import type { DatabaseHandle } from '../db/client';
import { settings } from '../db/schema';
import { SettingsStore } from './settings.store';

let handle: DatabaseHandle;
let store: SettingsStore;

beforeAll(async () => {
  handle = await createTestDatabase();
  store = new SettingsStore(handle.db, createTestSecretBox());
});
afterAll(async () => {
  await handle.close();
});

describe('SettingsStore', () => {
  const schema = z.object({ a: z.number(), b: z.string() });

  it('returns defaults and merges partial stored values', async () => {
    expect(await store.getJson('demo', schema, { a: 1, b: 'x' })).toEqual({ a: 1, b: 'x' });
    await store.setJson('demo', { a: 5 });
    expect(await store.getJson('demo', schema, { a: 1, b: 'x' })).toEqual({ a: 5, b: 'x' });
  });

  it('falls back to defaults when stored data is invalid', async () => {
    await store.setJson('broken', { a: 'nope' });
    expect(await store.getJson('broken', schema, { a: 1, b: 'x' })).toEqual({ a: 1, b: 'x' });
  });

  it('stores secrets encrypted', async () => {
    await store.setSecret('api.key', 'sk-secret');
    expect(await store.getSecret('api.key')).toBe('sk-secret');
    const rows = await handle.db.select().from(settings);
    const row = rows.find((entry) => entry.key === 'api.key');
    expect(row?.encrypted).toBe(true);
    expect(row?.value).not.toContain('sk-secret');
  });

  it('deletes values', async () => {
    await store.setSecret('gone', 'x');
    await store.delete('gone');
    expect(await store.has('gone')).toBe(false);
  });
});
