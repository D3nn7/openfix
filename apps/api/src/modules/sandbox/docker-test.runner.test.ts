import { Readable } from 'node:stream';
import Docker from 'dockerode';
import { describe, expect, it, vi } from 'vitest';
import { DockerodeTestRunner } from './docker-test.runner';
import { testNames } from './docker-test';

const RUN_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const names = testNames(RUN_ID);

const frame = (kind: 1 | 2, text: string): Buffer => {
  const data = Buffer.from(text);
  const header = Buffer.alloc(8);
  header[0] = kind;
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data]);
};

const notFound = Object.assign(new Error('not found'), { statusCode: 404 });

type Spec = Record<string, unknown>;

interface FakeContainer {
  start: ReturnType<typeof vi.fn>;
  inspect: ReturnType<typeof vi.fn>;
  wait: ReturnType<typeof vi.fn>;
  logs: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
}

function fakeDocker(options: { probeStatus?: string; image?: boolean } = {}) {
  const docker = new Docker();
  const created: Spec[] = [];
  const removed: string[] = [];
  const networks: Spec[] = [];
  const containers = new Map<string, FakeContainer>();

  const containerFor = (name: string): FakeContainer => {
    const existing = containers.get(name);
    if (existing) return existing;
    const isProbe = name === names.probe;
    const made: FakeContainer = {
      start: vi.fn(async () => undefined),
      inspect: vi.fn(async () => ({
        State: { Running: !isProbe, ExitCode: 0, OOMKilled: false },
      })),
      wait: vi.fn(async () => ({ StatusCode: 0 })),
      logs: vi.fn(async () =>
        isProbe
          ? frame(1, options.probeStatus ?? '200')
          : Buffer.concat([frame(1, 'listening on 3000\n'), frame(2, 'warn: dummy\n')]),
      ),
      remove: vi.fn(async () => {
        removed.push(`container:${name}`);
      }),
    };
    containers.set(name, made);
    return made;
  };

  const build = vi.fn(async (_context: unknown, _options: Spec) => Readable.from([]));
  Object.assign(docker, {
    buildImage: build,
    createContainer: vi.fn(async (spec: Spec) => {
      created.push(spec);
      return containerFor(spec['name'] as string);
    }),
    getContainer: vi.fn((name: string) => containerFor(name)),
    getImage: vi.fn((name: string) => ({
      inspect: async () => {
        if (options.image === false) throw notFound;
        return {};
      },
      remove: async () => {
        removed.push(`image:${name}`);
      },
    })),
    getNetwork: vi.fn((name: string) => ({
      inspect: async () => {
        if (!networks.some((entry) => entry['Name'] === name)) throw notFound;
        return {};
      },
      remove: async () => {
        removed.push(`network:${name}`);
      },
    })),
    createNetwork: vi.fn(async (spec: Spec) => {
      networks.push(spec);
    }),
  });
  return { docker, created, removed, networks, build };
}

const runner = (docker: Docker) =>
  new DockerodeTestRunner(docker, {
    probeImage: 'openfix-sandbox:latest',
    sleep: async () => undefined,
  });

describe('DockerodeTestRunner.build', () => {
  it('builds on the per-run network with limits, labels and no pull side effects', async () => {
    const { docker, build, networks } = fakeDocker();
    Object.assign(docker.modem, {
      followProgress: (
        _stream: unknown,
        done: (error: unknown) => void,
        progress: (event: Record<string, string>) => void,
      ) => {
        progress({ stream: 'Step 1/2 : FROM node:22-slim\n' });
        done(null);
      },
    });
    const context = Readable.from([Buffer.alloc(0)]);
    const result = await runner(docker).build({
      runId: RUN_ID,
      context,
      dockerfile: 'docker/app.Dockerfile',
      buildArgs: { NODE_ENV: 'production' },
      target: 'runtime',
      timeoutMs: 60_000,
    });
    expect(result.ok).toBe(true);
    expect(result.log).toContain('FROM node:22-slim');
    expect(networks[0]).toMatchObject({
      Name: names.network,
      Driver: 'bridge',
      Labels: { 'openfix.test': 'true', 'openfix.run': RUN_ID },
    });
    const options = build.mock.calls[0]?.[1] ?? {};
    expect(options).toMatchObject({
      t: names.image,
      dockerfile: 'docker/app.Dockerfile',
      buildargs: { NODE_ENV: 'production' },
      target: 'runtime',
      networkmode: names.network,
      rm: true,
      forcerm: true,
      labels: { 'openfix.test': 'true', 'openfix.run': RUN_ID },
    });
    expect(options['memory']).toBeGreaterThan(0);
    expect(options['memswap']).toBe(options['memory']);
    expect(options['cpuquota']).toBeGreaterThan(0);
    // Never the host network, never version 2 (BuildKit needs a session we do not provide).
    expect(options['networkmode']).not.toBe('host');
    expect(options['version']).toBeUndefined();
    expect(context.destroyed).toBe(true);
  });

  it('reports a failing build with the daemon message', async () => {
    const { docker } = fakeDocker();
    Object.assign(docker.modem, {
      followProgress: (
        _stream: unknown,
        done: (error: unknown) => void,
        progress: (event: Record<string, string>) => void,
      ) => {
        progress({ stream: 'Step 2/2 : RUN npm ci\n' });
        progress({ error: 'The command returned a non-zero code: 1' });
        done(new Error('The command returned a non-zero code: 1'));
      },
    });
    const result = await runner(docker).build({
      runId: RUN_ID,
      context: Readable.from([]),
      dockerfile: 'Dockerfile',
      buildArgs: {},
      timeoutMs: 60_000,
    });
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.log).toContain('non-zero code');
  });

  it('gives up when the build exceeds the timeout', async () => {
    const { docker } = fakeDocker();
    Object.assign(docker.modem, { followProgress: () => undefined });
    const result = await runner(docker).build({
      runId: RUN_ID,
      context: Readable.from([]),
      dockerfile: 'Dockerfile',
      buildArgs: {},
      timeoutMs: 20,
    });
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
  });
});

describe('DockerodeTestRunner.run', () => {
  it('starts a hardened container, probes it from a second container and removes both', async () => {
    const { docker, created, removed } = fakeDocker();
    const outcome = await runner(docker).run({
      runId: RUN_ID,
      env: { PORT: '3000' },
      port: 3000,
      healthPath: '/health',
      waitSeconds: 10,
    });
    expect(outcome.state).toBe('running');
    expect(outcome.health).toMatchObject({ ok: true, status: 200, attempts: 1, path: '/health' });
    expect(outcome.logs).toContain('listening on 3000');

    const app = created.find((spec) => spec['name'] === names.app) ?? {};
    expect(app).toMatchObject({
      Image: names.image,
      Env: ['PORT=3000'],
      Labels: { 'openfix.test': 'true', 'openfix.run': RUN_ID },
    });
    const host = (app['HostConfig'] ?? {}) as Spec;
    expect(host).toMatchObject({
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      NetworkMode: names.network,
      RestartPolicy: { Name: 'no' },
    });
    expect(host['PidsLimit']).toBeGreaterThan(0);
    expect(host['Memory']).toBeGreaterThan(0);
    expect(host['MemorySwap']).toBe(host['Memory']);
    for (const forbidden of [
      'Binds',
      'Mounts',
      'Devices',
      'PidMode',
      'IpcMode',
      'UsernsMode',
      'PortBindings',
    ]) {
      expect(host[forbidden]).toBeUndefined();
    }
    expect(host['CapAdd']).not.toContain('SYS_ADMIN');
    expect(host['CapAdd']).not.toContain('NET_ADMIN');

    const probe = created.find((spec) => spec['name'] === names.probe) ?? {};
    expect(probe['Cmd']).toContain(`http://${names.app}:3000/health`);
    expect(probe['HostConfig']).toMatchObject({
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      NetworkMode: names.network,
    });
    expect(removed).toContain(`container:${names.app}`);
    expect(removed).toContain(`container:${names.probe}`);
  });

  it('retries the health request and reports the last failure', async () => {
    const { docker } = fakeDocker({ probeStatus: '000' });
    let ticks = 0;
    const slow = new DockerodeTestRunner(docker, {
      probeImage: 'img',
      sleep: async () => {
        ticks += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
    });
    const outcome = await slow.run({
      runId: RUN_ID,
      env: {},
      port: 8080,
      healthPath: '/up',
      waitSeconds: 5,
    });
    expect(outcome.health?.ok).toBe(false);
    expect(outcome.health?.status).toBeNull();
    expect(outcome.health?.attempts).toBeGreaterThan(1);
    expect(ticks).toBeGreaterThan(0);
  });

  it('reports a crash with exit code and out-of-memory flag', async () => {
    const { docker } = fakeDocker();
    const crashed = {
      start: vi.fn(async () => undefined),
      inspect: vi.fn(async () => ({ State: { Running: false, ExitCode: 137, OOMKilled: true } })),
      wait: vi.fn(),
      logs: vi.fn(async () => frame(2, 'Killed\n')),
      remove: vi.fn(async () => undefined),
    };
    Object.assign(docker, {
      getContainer: vi.fn(() => crashed),
      createContainer: vi.fn(async () => crashed),
    });
    const outcome = await runner(docker).run({
      runId: RUN_ID,
      env: {},
      port: null,
      healthPath: null,
      waitSeconds: 5,
    });
    expect(outcome).toMatchObject({ state: 'exited', exitCode: 137, oomKilled: true });
    expect(outcome.logs).toContain('Killed');
    expect(crashed.remove).toHaveBeenCalled();
  });

  it('says so when no image was built', async () => {
    const { docker, created } = fakeDocker({ image: false });
    const outcome = await runner(docker).run({
      runId: RUN_ID,
      env: {},
      port: null,
      healthPath: null,
      waitSeconds: 5,
    });
    expect(outcome.imageMissing).toBe(true);
    expect(created).toHaveLength(0);
  });
});

describe('DockerodeTestRunner cleanup', () => {
  it('removes containers, the network and the image of a run', async () => {
    const { docker, removed } = fakeDocker();
    await runner(docker).cleanup(RUN_ID);
    expect(removed).toEqual(
      expect.arrayContaining([
        `container:${names.app}`,
        `container:${names.probe}`,
        `network:${names.network}`,
        `image:${names.image}`,
      ]),
    );
  });

  it('reconcile only removes resources of runs that are no longer active', async () => {
    const { docker, removed } = fakeDocker();
    const other = '11111111-2222-3333-4444-555555555555';
    Object.assign(docker, {
      listContainers: vi.fn(async () => [
        { Id: 'c-active', Labels: { 'openfix.run': RUN_ID } },
        { Id: 'c-stale', Labels: { 'openfix.run': other } },
        { Id: 'c-unlabeled', Labels: {} },
      ]),
      listNetworks: vi.fn(async () => [{ Id: 'n-stale', Labels: { 'openfix.run': other } }]),
      listImages: vi.fn(async () => [{ Id: 'i-active', Labels: { 'openfix.run': RUN_ID } }]),
    });
    const count = await runner(docker).reconcile(new Set([RUN_ID]));
    expect(count).toBe(3);
    expect(removed).toEqual(
      expect.arrayContaining(['container:c-stale', 'container:c-unlabeled', 'network:n-stale']),
    );
    expect(removed).not.toContain('container:c-active');
    expect(removed).not.toContain('image:i-active');
  });
});
