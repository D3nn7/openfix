import Docker from 'dockerode';
import { DockerFrameParser } from './demux';
import type { DockerConnection } from './docker.runtime';
import {
  TEST_LABEL,
  TEST_RUN_LABEL,
  testNames,
  type DockerTestRunner,
  type TestBuildOptions,
  type TestBuildOutcome,
  type TestHealth,
  type TestRunOptions,
  type TestRunOutcome,
} from './docker-test';

export interface DockerTestRunnerOptions {
  /** Image with curl that probes the container from inside its network (the sandbox image). */
  probeImage: string;
  memoryMb?: number;
  cpus?: number;
  sleep?: (ms: number) => Promise<void>;
}

const LOG_CAP_CHARS = 64_000;
const LOG_TAIL_LINES = 200;
const PROBE_TIMEOUT_SECONDS = 4;
/** What typical entrypoints need (chown, drop privileges, bind low ports); everything else is gone. */
const APP_CAPABILITIES = [
  'CHOWN',
  'DAC_OVERRIDE',
  'FOWNER',
  'KILL',
  'NET_BIND_SERVICE',
  'SETGID',
  'SETUID',
];

const statusCodeOf = (error: unknown): number | undefined =>
  (error as { statusCode?: number }).statusCode;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class DockerodeTestRunner implements DockerTestRunner {
  private readonly docker: Docker;
  private readonly memory: number;
  private readonly cpus: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    connection: DockerConnection | Docker,
    private readonly options: DockerTestRunnerOptions,
  ) {
    this.docker =
      connection instanceof Docker
        ? connection
        : new Docker({ host: connection.host, port: connection.port, protocol: 'http' });
    this.memory = (options.memoryMb ?? 1536) * 1024 * 1024;
    this.cpus = options.cpus ?? 1;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async build(options: TestBuildOptions): Promise<TestBuildOutcome> {
    const names = testNames(options.runId);
    const started = Date.now();
    const labels = { [TEST_LABEL]: 'true', [TEST_RUN_LABEL]: options.runId };
    let log = '';
    const append = (text: string): void => {
      log = (log + text).slice(-LOG_CAP_CHARS);
    };
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), options.timeoutMs);
    try {
      await this.ensureNetwork(options.runId, names.network);
      const stream = await this.docker.buildImage(options.context, {
        t: names.image,
        dockerfile: options.dockerfile,
        buildargs: options.buildArgs,
        ...(options.target ? { target: options.target } : {}),
        ...(options.registryAuth
          ? {
              registryconfig: {
                [options.registryAuth.registry]: {
                  username: options.registryAuth.username,
                  password: options.registryAuth.password,
                },
              },
            }
          : {}),
        labels,
        networkmode: names.network,
        rm: true,
        forcerm: true,
        memory: this.memory,
        memswap: this.memory,
        cpuperiod: 100_000,
        cpuquota: Math.round(this.cpus * 100_000),
        abortSignal: abort.signal,
      });
      abort.signal.addEventListener('abort', () => {
        (stream as { destroy?: () => void }).destroy?.();
      });
      const failure = await new Promise<string | null>((resolve) => {
        abort.signal.addEventListener('abort', () => resolve('timeout'));
        this.docker.modem.followProgress(
          stream,
          (error: unknown) => resolve(error ? message(error) : null),
          (event: { stream?: string; status?: string; error?: string }) => {
            if (event.stream) append(event.stream);
            else if (event.status) append(`${event.status}\n`);
            if (event.error) append(`${event.error}\n`);
          },
        );
      });
      const timedOut = abort.signal.aborted;
      if (failure && !timedOut) append(`${failure}\n`);
      return { ok: failure === null, timedOut, log, durationMs: Date.now() - started };
    } catch (error) {
      append(`${message(error)}\n`);
      return { ok: false, timedOut: abort.signal.aborted, log, durationMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
      options.context.destroy();
    }
  }

  async run(options: TestRunOptions): Promise<TestRunOutcome> {
    const names = testNames(options.runId);
    const started = Date.now();
    const empty = {
      imageMissing: false,
      state: 'exited' as const,
      exitCode: null,
      oomKilled: false,
      logs: '',
      health: null,
      durationMs: 0,
    };
    try {
      await this.docker.getImage(names.image).inspect();
    } catch (error) {
      if (statusCodeOf(error) === 404) return { ...empty, imageMissing: true };
      throw error;
    }
    await this.ensureNetwork(options.runId, names.network);
    await this.removeContainer(names.app);

    const container = await this.docker.createContainer({
      name: names.app,
      Image: names.image,
      Env: Object.entries(options.env).map(([key, value]) => `${key}=${value}`),
      Labels: { [TEST_LABEL]: 'true', [TEST_RUN_LABEL]: options.runId },
      HostConfig: {
        Memory: this.memory,
        MemorySwap: this.memory,
        NanoCpus: Math.round(this.cpus * 1e9),
        PidsLimit: 512,
        CapDrop: ['ALL'],
        CapAdd: APP_CAPABILITIES,
        SecurityOpt: ['no-new-privileges'],
        NetworkMode: names.network,
        Privileged: false,
        RestartPolicy: { Name: 'no' },
        LogConfig: { Type: 'json-file', Config: { 'max-size': '5m', 'max-file': '1' } },
      },
    });

    try {
      await container.start();
      const wantsHealth = options.port !== null && options.healthPath !== null;
      const waitMs = (wantsHealth ? options.waitSeconds : Math.min(options.waitSeconds, 10)) * 1000;
      const deadline = Date.now() + waitMs;
      let health: TestHealth | null = null;
      let attempts = 0;
      let state: 'running' | 'exited' = 'running';
      let exitCode: number | null = null;
      let oomKilled = false;

      for (;;) {
        const info = await container.inspect();
        if (!info.State.Running) {
          state = 'exited';
          exitCode = info.State.ExitCode ?? null;
          oomKilled = info.State.OOMKilled === true;
          break;
        }
        if (wantsHealth && options.port !== null && options.healthPath !== null) {
          const attempt = await this.probe(
            options.runId,
            names.app,
            options.port,
            options.healthPath,
          );
          attempts += 1;
          health = {
            path: options.healthPath,
            attempts,
            ok: attempt.status !== null && attempt.status >= 200 && attempt.status < 400,
            status: attempt.status,
            error: attempt.error,
          };
          if (health.ok) break;
        }
        if (Date.now() >= deadline) break;
        await this.sleep(wantsHealth ? 1500 : 1000);
      }

      return {
        imageMissing: false,
        state,
        exitCode,
        oomKilled,
        logs: await this.tailLogs(names.app),
        health,
        durationMs: Date.now() - started,
      };
    } finally {
      await this.removeContainer(names.app);
    }
  }

  async cleanup(runId: string): Promise<void> {
    const names = testNames(runId);
    await this.removeContainer(names.app);
    await this.removeContainer(names.probe);
    await this.ignoreMissing(() => this.docker.getNetwork(names.network).remove());
    await this.ignoreMissing(() => this.docker.getImage(names.image).remove({ force: true }));
  }

  async reconcile(activeRunIds: ReadonlySet<string>): Promise<number> {
    const filters = { label: [`${TEST_LABEL}=true`] };
    let removed = 0;
    const stale = (labels: Record<string, string> | null | undefined): boolean =>
      !activeRunIds.has(labels?.[TEST_RUN_LABEL] ?? '');

    for (const entry of await this.docker.listContainers({ all: true, filters })) {
      if (!stale(entry.Labels)) continue;
      await this.ignoreMissing(() =>
        this.docker.getContainer(entry.Id).remove({ force: true, v: true }),
      );
      removed += 1;
    }
    for (const entry of await this.docker.listNetworks({ filters })) {
      if (!stale(entry.Labels)) continue;
      await this.ignoreMissing(() => this.docker.getNetwork(entry.Id).remove());
      removed += 1;
    }
    for (const entry of await this.docker.listImages({ filters })) {
      if (!stale(entry.Labels)) continue;
      await this.ignoreMissing(() => this.docker.getImage(entry.Id).remove({ force: true }));
      removed += 1;
    }
    return removed;
  }

  /** One HTTP request against the container from a throwaway container in the same network. */
  private async probe(
    runId: string,
    appName: string,
    port: number,
    healthPath: string,
  ): Promise<{ status: number | null; error: string | null }> {
    const names = testNames(runId);
    await this.removeContainer(names.probe);
    const container = await this.docker.createContainer({
      name: names.probe,
      Image: this.options.probeImage,
      User: 'sandbox',
      Cmd: [
        'curl',
        '-sS',
        '-o',
        '/dev/null',
        '-m',
        String(PROBE_TIMEOUT_SECONDS),
        '-w',
        '%{http_code}',
        `http://${appName}:${port}${healthPath}`,
      ],
      Labels: { [TEST_LABEL]: 'true', [TEST_RUN_LABEL]: runId },
      HostConfig: {
        Memory: 64 * 1024 * 1024,
        MemorySwap: 64 * 1024 * 1024,
        PidsLimit: 32,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        NetworkMode: names.network,
        Privileged: false,
      },
    });
    try {
      await container.start();
      await container.wait();
      const output = await this.logText(names.probe, 50);
      const code = /(\d{3})\s*$/.exec(output.stdout.trim())?.[1];
      const status = code && code !== '000' ? Number(code) : null;
      return {
        status,
        error: status === null ? output.stderr.trim().slice(0, 200) || 'no answer' : null,
      };
    } catch (error) {
      return { status: null, error: message(error) };
    } finally {
      await this.removeContainer(names.probe);
    }
  }

  private async tailLogs(name: string): Promise<string> {
    return (await this.logText(name, LOG_TAIL_LINES)).merged.slice(-LOG_CAP_CHARS);
  }

  private async logText(
    name: string,
    tail: number,
  ): Promise<{ stdout: string; stderr: string; merged: string }> {
    const buffer = await this.docker.getContainer(name).logs({ stdout: true, stderr: true, tail });
    const parser = new DockerFrameParser();
    let stdout = '';
    let stderr = '';
    let merged = '';
    for (const frame of parser.push(buffer)) {
      const text = frame.data.toString('utf8');
      merged += text;
      if (frame.kind === 'stderr') stderr += text;
      else stdout += text;
    }
    return { stdout, stderr, merged };
  }

  private async ensureNetwork(runId: string, name: string): Promise<void> {
    try {
      await this.docker.getNetwork(name).inspect();
    } catch {
      try {
        await this.docker.createNetwork({
          Name: name,
          Driver: 'bridge',
          Labels: { [TEST_LABEL]: 'true', [TEST_RUN_LABEL]: runId },
        });
      } catch (error) {
        if (statusCodeOf(error) !== 409) throw error;
      }
    }
  }

  private async removeContainer(name: string): Promise<void> {
    await this.ignoreMissing(() => this.docker.getContainer(name).remove({ force: true, v: true }));
  }

  private async ignoreMissing(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      const code = statusCodeOf(error);
      if (code !== 404 && code !== 409) throw error;
    }
  }
}
