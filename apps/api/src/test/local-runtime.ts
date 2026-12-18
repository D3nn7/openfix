import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type {
  ExecOptions,
  ExecResult,
  SandboxRuntime,
  SandboxSpec,
  SandboxState,
} from '../modules/sandbox/sandbox.runtime';

export class LocalSandboxRuntime implements SandboxRuntime {
  readonly created: SandboxSpec[] = [];
  private readonly boxes = new Map<string, string>();
  private root: string | null = null;

  async ensureReady(): Promise<void> {
    this.root ??= await mkdtemp(path.join(os.tmpdir(), 'openfix-local-sandbox-'));
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async create(spec: SandboxSpec): Promise<void> {
    await this.ensureReady();
    const dir = path.join(this.root as string, spec.name);
    await mkdir(path.join(dir, 'workspace'), { recursive: true });
    this.boxes.set(spec.name, dir);
    this.created.push(spec);
  }

  hostPath(name: string, containerPath: string): string {
    const dir = this.boxes.get(name);
    if (!dir) throw new Error(`sandbox ${name} does not exist`);
    return path.join(dir, containerPath.replace(/^\/+/, ''));
  }

  async exec(name: string, command: string[], options: ExecOptions): Promise<ExecResult> {
    const cwd = this.hostPath(name, options.cwd ?? '/workspace');
    const workspace = this.hostPath(name, '/workspace');
    const context = this.hostPath(name, '/openfix/context');
    const toHost = (value: string): string =>
      value
        .replace(/\/workspace(?![\w-])/g, workspace)
        .replace(/\/openfix\/context(?![\w-])/g, context);
    const toSandbox = (value: string): string => value.split(workspace).join('/workspace');
    return new Promise((resolve) => {
      const child = spawn(toHost(command[0] as string), command.slice(1).map(toHost), {
        cwd,
        env: { ...process.env, HOME: this.hostPath(name, '/home'), ...options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, options.timeoutMs);
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({
          exitCode: 127,
          stdout: '',
          stdoutBuffer: Buffer.alloc(0),
          stderr: String(error),
          timedOut: false,
          truncated: false,
        });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const raw = Buffer.concat(out);
        const stdoutBuffer = raw.includes(workspace)
          ? Buffer.from(toSandbox(raw.toString('utf8')))
          : raw;
        resolve({
          exitCode: code,
          stdout: stdoutBuffer.toString('utf8'),
          stdoutBuffer,
          stderr: toSandbox(Buffer.concat(err).toString('utf8')),
          timedOut,
          truncated: false,
        });
      });
      if (options.stdin !== undefined) child.stdin.end(options.stdin);
      else child.stdin.end();
    });
  }

  async putArchive(name: string, destination: string, archive: Readable | Buffer): Promise<void> {
    const target = this.hostPath(name, destination);
    await mkdir(target, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      const tar = spawn('tar', ['-x', '--no-same-owner', '-C', target], {
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      const stderr: Buffer[] = [];
      tar.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
      tar.on('error', reject);
      tar.on('close', (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`tar exited with ${code}: ${Buffer.concat(stderr).toString()}`)),
      );
      if (Buffer.isBuffer(archive)) tar.stdin.end(archive);
      else archive.pipe(tar.stdin);
    });
  }

  async readArchive(name: string, directory: string): Promise<Readable> {
    const tar = spawn('tar', ['-c', '-C', this.hostPath(name, directory), '.'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return tar.stdout;
  }

  async readFile(name: string, filePath: string, maxBytes: number): Promise<Buffer | null> {
    try {
      const full = this.hostPath(name, filePath);
      if (!(await stat(full)).isFile()) return null;
      return (await readFile(full)).subarray(0, maxBytes);
    } catch {
      return null;
    }
  }

  async writeFile(name: string, filePath: string, content: Buffer): Promise<void> {
    const full = this.hostPath(name, filePath);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }

  async state(name: string): Promise<SandboxState> {
    return this.boxes.has(name) ? 'running' : 'missing';
  }

  async remove(name: string): Promise<void> {
    const dir = this.boxes.get(name);
    this.boxes.delete(name);
    if (dir) await rm(dir, { recursive: true, force: true });
  }

  async listByLabel(): Promise<string[]> {
    return [...this.boxes.keys()];
  }

  async dispose(): Promise<void> {
    if (this.root) await rm(this.root, { recursive: true, force: true });
  }
}
