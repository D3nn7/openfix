import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { buildApp } from '../app';
import { loadConfig } from '../config/env';
import { createContainer } from '../container';
import { HEARTBEAT_KEY } from '../modules/dashboard/dashboard.service';
import { CliGitClient } from '../modules/fixes/git.client';
import { FIX_JOB, type FixJobPayload } from '../modules/fixes/fix.service';
import { createLogger } from '../platform/logger';
import { JobRunner } from '../platform/jobs/runner';
import { createTestDatabase, createTestSecretBox } from '../test/db';
import { LocalSandboxRuntime } from '../test/local-runtime';
import { createDemoTransport, installDemoBackends } from './demo-fakes';
import { DEMO_ADMIN, seedDemoData } from './demo-seed';

const fixPayload = z.object({ runId: z.uuid(), phase: z.enum(['run', 'publish']) });

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...args], {
    cwd,
    stdio: 'ignore',
    env: { PATH: process.env['PATH'] ?? '', HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' },
  });
}

async function createDemoRemote(root: string): Promise<string> {
  const remote = path.join(root, 'remote.git');
  const checkout = path.join(root, 'checkout');
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'init', '-q', '-b', 'main', checkout);
  await writeFile(
    path.join(checkout, 'package.json'),
    '{\n  "name": "shop",\n  "dependencies": {\n    "lodash": "4.17.0"\n  }\n}\n',
  );
  await writeFile(path.join(checkout, 'README.md'), '# Shop\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-q', '-m', 'initial');
  git(checkout, 'push', '-q', remote, 'main');
  return remote;
}

async function main(): Promise<void> {
  const empty = process.env['DEMO_EMPTY'] === '1';
  const config = loadConfig({
    NODE_ENV: 'development',
    PORT: process.env['PORT'] ?? '3000',
    APP_URL: process.env['APP_URL'] ?? 'http://localhost:5173',
    LOG_LEVEL: process.env['LOG_LEVEL'] ?? 'warn',
  });
  const root = await mkdtemp(path.join(os.tmpdir(), 'openfix-demo-'));
  const remote = await createDemoRemote(root);
  const logger = createLogger(config.env.LOG_LEVEL);
  const handle = await createTestDatabase();
  const runtime = new LocalSandboxRuntime();
  const container = createContainer({
    config: { ...config, env: { ...config.env, DATA_DIR: path.join(root, 'data') } },
    logger,
    db: handle.db,
    box: createTestSecretBox(),
    runtime,
    git: new CliGitClient(['file:']),
    transport: createDemoTransport(),
  });
  installDemoBackends(container, remote);
  if (!empty) await seedDemoData(container);

  const app = await buildApp(container);
  await app.listen({ host: config.env.HOST, port: config.env.PORT });

  const runner = new JobRunner({
    queue: container.queue,
    logger,
    handlers: {
      [FIX_JOB]: {
        concurrency: () => 1,
        handle: async (job) =>
          container.fixes.execute(fixPayload.parse(job.payload) as FixJobPayload),
      },
    },
  });
  runner.start();
  const beat = (): Promise<void> =>
    container.store.setJson(HEARTBEAT_KEY, { at: container.clock().toISOString() });
  await beat();
  const heartbeat = setInterval(() => void beat(), 20_000);

  process.stdout.write(
    [
      `OpenFix demo API on http://localhost:${config.env.PORT} (UI origin ${config.appOrigin})`,
      empty
        ? 'Empty instance: use the setup wizard.'
        : `Login: ${DEMO_ADMIN.email} / ${DEMO_ADMIN.password}`,
      'Data is in memory and gone when you stop the demo.',
      '',
    ].join('\n'),
  );

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    clearInterval(heartbeat);
    await runner.stop();
    await app.close();
    await runtime.dispose();
    await handle.close();
    await rm(root, { recursive: true, force: true });
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
