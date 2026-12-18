import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { loadConfig } from '../config/env';
import { createContainer, type Container, type ContainerDeps } from '../container';
import type { DatabaseHandle } from '../platform/db/client';
import type { FetchFn } from '../platform/http/request';
import { createLogger } from '../platform/logger';
import { createTestDatabase, createTestSecretBox } from './db';

export interface TestApp {
  app: FastifyInstance;
  container: Container;
  handle: DatabaseHandle;
  cookie: string;
  login(): Promise<void>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  fetch?: FetchFn;
  env?: Record<string, string>;
  configure?: (container: Container) => void;
  deps?: Partial<Omit<ContainerDeps, 'config' | 'logger' | 'db' | 'box'>>;
}

export const TEST_ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery' };

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const handle = await createTestDatabase();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_URL: 'http://localhost:8080',
    LOG_LEVEL: 'silent',
    ...options.env,
  });
  const container = createContainer({
    config,
    logger: createLogger('silent'),
    db: handle.db,
    box: createTestSecretBox(),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...options.deps,
  });
  options.configure?.(container);
  const app = await buildApp(container);
  await app.ready();

  const testApp: TestApp = {
    app,
    container,
    handle,
    cookie: '',
    async login() {
      const response = await app.inject({
        method: 'POST',
        url: '/api/setup/admin',
        payload: TEST_ADMIN,
      });
      const setCookie = response.headers['set-cookie'];
      const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      testApp.cookie = (raw ?? '').split(';')[0] ?? '';
    },
    async close() {
      await app.close();
      await handle.close();
    },
  };
  return testApp;
}
