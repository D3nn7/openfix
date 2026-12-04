import path from 'node:path';
import { Readable } from 'node:stream';
import Docker from 'dockerode';
import { pack } from 'tar-stream';
import { DockerFrameParser, OutputCollector } from './demux';
import {
  DEFAULT_MAX_OUTPUT,
  type ExecOptions,
  type ExecResult,
  type SandboxRuntime,
  type SandboxSpec,
  type SandboxState,
} from './sandbox.runtime';

const SANDBOX_USER = 'sandbox';
const CLIENT_GRACE_MS = 20_000;

export interface DockerConnection {
  host: string;
  port: number;
}

export class DockerSandboxRuntime implements SandboxRuntime {
  private readonly docker: Docker;

  constructor(connection: DockerConnection | Docker) {
    this.docker =
      connection instanceof Docker
        ? connection
        : new Docker({ host: connection.host, port: connection.port, protocol: 'http' });
  }

  async ping(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  async ensureReady(image: string, network: string): Promise<void> {
    try {
      await this.docker.getImage(image).inspect();
    } catch {
      await this.pull(image);
    }
    try {
      await this.docker.getNetwork(network).inspect();
    } catch {
      try {
        await this.docker.createNetwork({
          Name: network,
          Driver: 'bridge',
          Labels: { 'openfix.managed': 'true' },
        });
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode !== 409) throw error;
      }
    }
  }

  async create(spec: SandboxSpec): Promise<void> {
    const container = await this.docker.createContainer({
      name: spec.name,
      Image: spec.image,
      Cmd: ['sleep', 'infinity'],
      User: SANDBOX_USER,
      WorkingDir: '/workspace',
      Labels: spec.labels,
      Tty: false,
      HostConfig: {
        Memory: spec.memoryMb * 1024 * 1024,
        MemorySwap: spec.memoryMb * 1024 * 1024,
        NanoCpus: Math.round(spec.cpus * 1e9),
        PidsLimit: 1024,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        NetworkMode: spec.network,
        Init: true,
        Privileged: false,
      },
    });
    await container.start();
  }

  async exec(name: string, command: string[], options: ExecOptions): Promise<ExecResult> {
    const container = this.docker.getContainer(name);
    const seconds = Math.max(1, Math.ceil(options.timeoutMs / 1000));
    const exec = await container.exec({
      Cmd: ['timeout', '-k', '5', String(seconds), ...command],
      AttachStdout: true,
      AttachStderr: true,
      AttachStdin: options.stdin !== undefined,
      WorkingDir: options.cwd ?? '/workspace',
      Env: Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${value}`),
      User: SANDBOX_USER,
    });
    const stream = (await exec.start({
      hijack: true,
      stdin: options.stdin !== undefined,
    })) as NodeJS.ReadWriteStream & {
      destroy(): void;
    };

    const parser = new DockerFrameParser();
    const collector = new OutputCollector(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT);
    let guardTriggered = false;

    await new Promise<void>((resolve) => {
      const guard = setTimeout(() => {
        guardTriggered = true;
        stream.destroy();
        resolve();
      }, options.timeoutMs + CLIENT_GRACE_MS);
      const finish = (): void => {
        clearTimeout(guard);
        resolve();
      };
      stream.on('data', (chunk: Buffer) => {
        for (const frame of parser.push(chunk)) collector.add(frame.kind, frame.data);
      });
      stream.on('end', finish);
      stream.on('close', finish);
      stream.on('error', finish);
      if (options.stdin !== undefined) {
        stream.write(options.stdin);
        stream.end();
      }
    });

    const exitCode = await this.exitCodeOf(exec);
    return {
      exitCode,
      stdout: collector.text('stdout'),
      stdoutBuffer: collector.bytes('stdout'),
      stderr: collector.text('stderr'),
      timedOut: guardTriggered || exitCode === 124 || exitCode === 137,
      truncated: collector.truncated,
    };
  }

  async putArchive(name: string, destination: string, archive: Readable | Buffer): Promise<void> {
    await this.docker.getContainer(name).putArchive(archive, { path: destination });
  }

  async readArchive(name: string, directory: string): Promise<Readable> {
    const stream = await this.docker
      .getContainer(name)
      .getArchive({ path: `${directory.replace(/\/+$/, '')}/.` });
    return stream as Readable;
  }

  async readFile(name: string, filePath: string, maxBytes: number): Promise<Buffer | null> {
    const result = await this.exec(
      name,
      ['bash', '-c', 'test -f "$1" && head -c "$2" -- "$1"', 'read', filePath, String(maxBytes)],
      {
        timeoutMs: 30_000,
        maxOutputBytes: maxBytes + 1024,
      },
    );
    if (result.exitCode !== 0) return null;
    return result.stdoutBuffer;
  }

  async writeFile(name: string, filePath: string, content: Buffer, mode = 0o644): Promise<void> {
    const directory = path.posix.dirname(filePath);
    const mkdir = await this.exec(name, ['mkdir', '-p', directory], { timeoutMs: 30_000 });
    if (mkdir.exitCode !== 0)
      throw new Error(`Could not create ${directory}: ${mkdir.stderr.trim()}`);
    const archive = pack();
    archive.entry(
      { name: path.posix.basename(filePath), mode, uid: 1000, gid: 1000, size: content.length },
      content,
    );
    archive.finalize();
    await this.putArchive(name, directory, Readable.from(archive));
  }

  async state(name: string): Promise<SandboxState> {
    try {
      const info = await this.docker.getContainer(name).inspect();
      return info.State.Running ? 'running' : 'stopped';
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404) return 'missing';
      throw error;
    }
  }

  async remove(name: string): Promise<void> {
    try {
      await this.docker.getContainer(name).remove({ force: true, v: true });
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 404) throw error;
    }
  }

  async listByLabel(label: string): Promise<string[]> {
    const containers = await this.docker.listContainers({ all: true, filters: { label: [label] } });
    return containers.map((entry) => (entry.Names[0] ?? '').replace(/^\//, '')).filter(Boolean);
  }

  private async pull(image: string): Promise<void> {
    const stream = await this.docker.pull(image);
    await new Promise<void>((resolve, reject) => {
      this.docker.modem.followProgress(stream, (error: Error | null) =>
        error ? reject(error) : resolve(),
      );
    });
  }

  private async exitCodeOf(exec: Docker.Exec): Promise<number | null> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const info = await exec.inspect();
      if (!info.Running) return info.ExitCode ?? null;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }
}
