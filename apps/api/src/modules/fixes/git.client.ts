import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import os from 'node:os';

export interface GitClient {
  clone(input: {
    url: string;
    token: string;
    branch: string;
    dir: string;
    depth: number;
  }): Promise<{ sha: string }>;
  prepareBranch(dir: string, input: { branch: string; baseSha: string }): Promise<void>;
  applyPatch(dir: string, patch: string): Promise<boolean>;
  commit(
    dir: string,
    input: { message: string; authorName: string; authorEmail: string },
  ): Promise<string | null>;
  push(input: { dir: string; url: string; token: string; branch: string }): Promise<void>;
  remove(dir: string): Promise<void>;
}

const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

export function assertSafeRef(ref: string): void {
  if (!SAFE_REF.test(ref) || ref.includes('..') || ref.endsWith('/') || ref.endsWith('.lock')) {
    throw new Error(`Unsafe git ref: ${ref}`);
  }
}

interface RunOptions {
  cwd?: string;
  token?: string;
  input?: string;
  timeoutMs?: number;
}

export class CliGitClient implements GitClient {
  constructor(private readonly allowedProtocols: string[] = ['https:']) {}

  async clone(input: {
    url: string;
    token: string;
    branch: string;
    dir: string;
    depth: number;
  }): Promise<{ sha: string }> {
    assertSafeRef(input.branch);
    if (!this.allowedProtocols.some((protocol) => input.url.startsWith(`${protocol}//`))) {
      throw new Error('Only https repositories are supported');
    }
    await this.run(
      [
        'clone',
        '--depth',
        String(input.depth),
        '--single-branch',
        '--no-tags',
        '--branch',
        input.branch,
        input.url,
        input.dir,
      ],
      { token: input.token, timeoutMs: 600_000 },
    );
    const sha = (await this.run(['rev-parse', 'HEAD'], { cwd: input.dir })).trim();
    return { sha };
  }

  async prepareBranch(dir: string, input: { branch: string; baseSha: string }): Promise<void> {
    assertSafeRef(input.branch);
    assertSafeRef(input.baseSha);
    await this.run(['checkout', '-q', '-B', input.branch, input.baseSha], { cwd: dir });
    await this.run(['reset', '-q', '--hard', input.baseSha], { cwd: dir });
    await this.run(['clean', '-q', '-fdx'], { cwd: dir });
  }

  async applyPatch(dir: string, patch: string): Promise<boolean> {
    if (!patch.trim()) return false;
    await this.run(['apply', '--index', '--binary', '--whitespace=nowarn', '-'], {
      cwd: dir,
      input: patch,
    });
    return true;
  }

  async commit(
    dir: string,
    input: { message: string; authorName: string; authorEmail: string },
  ): Promise<string | null> {
    const staged = await this.run(['diff', '--cached', '--name-only'], { cwd: dir });
    if (!staged.trim()) return null;
    await this.run(
      [
        '-c',
        `user.name=${input.authorName}`,
        '-c',
        `user.email=${input.authorEmail}`,
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        'commit',
        '-q',
        '--no-verify',
        '-m',
        input.message,
      ],
      { cwd: dir },
    );
    return (await this.run(['rev-parse', 'HEAD'], { cwd: dir })).trim();
  }

  async push(input: { dir: string; url: string; token: string; branch: string }): Promise<void> {
    assertSafeRef(input.branch);
    await this.run(['push', '--force', input.url, `HEAD:refs/heads/${input.branch}`], {
      cwd: input.dir,
      token: input.token,
      timeoutMs: 300_000,
    });
  }

  async remove(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true });
  }

  private run(args: string[], options: RunOptions): Promise<string> {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: os.tmpdir(),
      LANG: 'C.UTF-8',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    };
    if (options.token) {
      const credentials = Buffer.from(`x-access-token:${options.token}`).toString('base64');
      env['GIT_CONFIG_COUNT'] = '1';
      env['GIT_CONFIG_KEY_0'] = 'http.extraheader';
      env['GIT_CONFIG_VALUE_0'] = `AUTHORIZATION: basic ${credentials}`;
    }
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd: options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      const timer = setTimeout(() => child.kill('SIGKILL'), options.timeoutMs ?? 120_000);
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve(Buffer.concat(out).toString('utf8'));
          return;
        }
        const detail = scrub(Buffer.concat(err).toString('utf8'), options.token);
        reject(new Error(`git ${args[0]} failed (${code}): ${detail.slice(0, 1000)}`));
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(options.input ?? '');
    });
  }
}

function scrub(text: string, token: string | undefined): string {
  if (!token) return text;
  const encoded = Buffer.from(`x-access-token:${token}`).toString('base64');
  return text.split(token).join('[redacted]').split(encoded).join('[redacted]');
}
