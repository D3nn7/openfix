import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pack } from 'tar-stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeDockerTestRunner } from '../../test/fake-docker-test';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import { createDockerTesting, filterContext, findBuildKitOnlySyntax } from './docker-tools';
import { createWorkerTools, type ToolExecutor } from './tools';

const SANDBOX = 'docker-tools';

async function entriesOf(stream: Readable): Promise<string[]> {
  const { extract } = await import('tar-stream');
  const names: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const parser = extract();
    parser.on('entry', (header, entry, next) => {
      names.push(header.name);
      entry.on('end', next);
      entry.resume();
    });
    parser.on('finish', resolve);
    parser.on('error', reject);
    stream.on('error', reject);
    stream.pipe(parser);
  });
  return names.sort();
}

function tarOf(files: Record<string, string>): Readable {
  const archive = pack();
  for (const [name, content] of Object.entries(files)) {
    archive.entry({ name }, content);
  }
  archive.finalize();
  return Readable.from(archive);
}

describe('findBuildKitOnlySyntax', () => {
  it.each([
    ['RUN --mount=type=cache,target=/root/.npm npm ci', 'RUN --mount'],
    ['RUN --network=none echo', 'RUN --mount'],
    ['COPY --link a b', 'COPY/ADD'],
    ['COPY --chown=1000:1000 --chmod=755 a b', 'COPY/ADD'],
    ['RUN <<EOF\necho hi\nEOF', 'heredoc'],
  ])('flags %s', (line, label) => {
    expect(findBuildKitOnlySyntax(`FROM node\n${line}\n`)).toContain(label);
  });

  it('accepts classic syntax and reports the line', () => {
    expect(findBuildKitOnlySyntax('FROM node:22\nRUN npm ci\nCOPY --chown=1000 . .\n')).toBeNull();
    expect(findBuildKitOnlySyntax('FROM node\nRUN npm ci\nCOPY --link . .\n')).toContain('line 3');
  });
});

describe('filterContext', () => {
  it('drops dependency folders and VCS data', async () => {
    const names = await entriesOf(
      filterContext(
        tarOf({
          Dockerfile: 'FROM scratch',
          'src/app.js': 'x',
          './node_modules/left-pad/index.js': 'x',
          'packages/a/node_modules/b/index.js': 'x',
          '.git/HEAD': 'ref',
          '.venv/bin/python': 'x',
          'pkg/__pycache__/m.pyc': 'x',
          '.dockerignore': 'x',
        }),
      ),
    );
    expect(names).toEqual(['.dockerignore', 'Dockerfile', 'src/app.js']);
  });

  it('fails when the context is too large', async () => {
    const stream = filterContext(tarOf({ 'big.bin': 'x'.repeat(2048) }), 1024);
    await expect(entriesOf(stream)).rejects.toThrow('larger than');
  });
});

describe('docker tools', () => {
  const runtime = new LocalSandboxRuntime();
  let runner: FakeDockerTestRunner;
  let tools: ToolExecutor;
  let counter = 0;

  const call = (name: string, input: Record<string, unknown>) =>
    tools.execute({ id: `t${(counter += 1)}`, name, input });
  const write = async (file: string, content: string): Promise<void> => {
    const target = runtime.hostPath(SANDBOX, `/workspace/${file}`);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  };

  beforeEach(async () => {
    runner = new FakeDockerTestRunner();
    await runtime.create({
      name: SANDBOX,
      image: 'local',
      network: 'local',
      memoryMb: 128,
      cpus: 1,
      labels: {},
    });
    tools = createWorkerTools({
      runtime,
      sandbox: SANDBOX,
      commandTimeoutSeconds: 5,
      docker: createDockerTesting({
        runId: 'run-1',
        sandbox: SANDBOX,
        runtime,
        runner,
        buildTimeoutSeconds: 60,
      }),
    });
  });

  afterEach(async () => {
    await runtime.remove(SANDBOX);
  });

  it('offers the tools only when Docker testing is wired in', () => {
    expect(tools.definitions().map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['docker_build', 'docker_run']),
    );
    const bare = createWorkerTools({ runtime, sandbox: SANDBOX, commandTimeoutSeconds: 5 });
    expect(bare.definitions().map((tool) => tool.name)).not.toContain('docker_build');
  });

  it('builds a subdirectory without dependency folders and reports success', async () => {
    await write('app/Dockerfile', 'FROM node:22-slim\nCOPY . .\n');
    await write('app/src/index.js', 'console.log(1)');
    await write('app/node_modules/x/index.js', 'x');
    await write('other/secret.txt', 'not in context');

    const result = await call('docker_build', {
      context: 'app',
      build_args: { NODE_ENV: 'production' },
      target: 'runtime',
    });
    expect(result.isError).toBe(false);
    expect(result.output).toContain('Build succeeded in 4s');
    expect(result.output).toContain('<untrusted_build_log>');
    expect(runner.builds).toEqual([
      {
        runId: 'run-1',
        dockerfile: 'Dockerfile',
        buildArgs: { NODE_ENV: 'production' },
        target: 'runtime',
        files: ['Dockerfile', 'src/index.js'],
      },
    ]);
  });

  it('reports a failed build with the log', async () => {
    await write('Dockerfile', 'FROM node:22-slim\nRUN npm ci\n');
    runner.buildOutcome = {
      ok: false,
      timedOut: false,
      log: 'npm ERR! missing lockfile\n',
      durationMs: 9000,
    };
    const result = await call('docker_build', {});
    expect(result.isError).toBe(true);
    expect(result.output).toContain('Build FAILED after 9s');
    expect(result.output).toContain('missing lockfile');
  });

  it('does not build Dockerfiles that need BuildKit and says what to do instead', async () => {
    await write('Dockerfile', 'FROM node:22\nRUN --mount=type=cache,target=/x npm ci\n');
    const result = await call('docker_build', {});
    expect(result.isError).toBe(false);
    expect(result.output).toContain('BuildKit-only syntax');
    expect(result.output).toContain('skipped');
    expect(runner.builds).toHaveLength(0);
  });

  it('rejects missing Dockerfiles, escaping paths and bad arguments', async () => {
    expect((await call('docker_build', {})).output).toContain('Dockerfile not found');
    expect((await call('docker_build', { context: '../etc' })).isError).toBe(true);
    expect((await call('docker_build', { dockerfile: '/etc/passwd' })).isError).toBe(true);
    expect((await call('docker_build', { dockerfile: '../Dockerfile' })).isError).toBe(true);
    expect((await call('docker_build', { build_args: { 'bad name': 'x' } })).isError).toBe(true);
    expect((await call('docker_build', { target: 'a b; rm' })).isError).toBe(true);
    expect(runner.builds).toHaveLength(0);
  });

  it('runs the image and summarizes health and logs', async () => {
    await write('Dockerfile', 'FROM node:22-slim\n');
    await call('docker_build', {});
    const result = await call('docker_run', {
      env: { PORT: '3000', DATABASE_URL: 'postgres://dummy' },
      port: 3000,
      health_path: '/health',
      wait_seconds: 20,
    });
    expect(result.isError).toBe(false);
    expect(result.output).toContain('still running');
    expect(result.output).toContain('Health request GET /health: 200');
    expect(result.output).toContain('listening on 3000');
    expect(runner.runs[0]).toEqual({
      runId: 'run-1',
      env: { PORT: '3000', DATABASE_URL: 'postgres://dummy' },
      port: 3000,
      healthPath: '/health',
      waitSeconds: 20,
    });
  });

  it('flags crashes, failed health requests and a missing image', async () => {
    expect((await call('docker_run', {})).output).toContain('Run docker_build first');

    await write('Dockerfile', 'FROM node:22-slim\n');
    await call('docker_build', {});
    runner.runOutcome = {
      imageMissing: false,
      state: 'exited',
      exitCode: 1,
      oomKilled: false,
      logs: 'Error: Cannot find module server.js\n',
      health: null,
      durationMs: 2000,
    };
    const crashed = await call('docker_run', {});
    expect(crashed.isError).toBe(true);
    expect(crashed.output).toContain('exited with code 1');
    expect(crashed.output).toContain('Cannot find module');

    runner.runOutcome = {
      ...runner.runOutcome,
      state: 'running',
      exitCode: null,
      health: { path: '/up', attempts: 5, ok: false, status: null, error: 'Connection refused' },
    };
    const unhealthy = await call('docker_run', { port: 8080, health_path: '/up' });
    expect(unhealthy.isError).toBe(true);
    expect(unhealthy.output).toContain('failed after 5 attempts');
    expect(unhealthy.output).toContain('Connection refused');
  });

  it('validates run arguments', async () => {
    expect((await call('docker_run', { health_path: '/up' })).output).toContain('needs the port');
    expect((await call('docker_run', { port: 70000 })).isError).toBe(true);
    expect((await call('docker_run', { port: 80, health_path: 'no-slash' })).isError).toBe(true);
    expect((await call('docker_run', { port: 80, health_path: '/a b' })).isError).toBe(true);
    expect((await call('docker_run', { env: { 'bad;name': 'x' } })).isError).toBe(true);
    expect((await call('docker_run', { wait_seconds: 1 })).isError).toBe(true);
    expect(runner.runs).toHaveLength(0);
  });
});
