import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeRef, CliGitClient } from './git.client';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

describe('assertSafeRef', () => {
  it('accepts normal branch names and commit shas', () => {
    expect(() => assertSafeRef('main')).not.toThrow();
    expect(() => assertSafeRef('openfix/my-app-1a2b3c4d')).not.toThrow();
    expect(() => assertSafeRef('a'.repeat(40))).not.toThrow();
  });

  it.each(['-rf', '../x', 'a..b', 'a b', 'x;rm', 'foo/', 'foo.lock', '', '--upload-pack=evil'])(
    'rejects %j',
    (ref) => {
      expect(() => assertSafeRef(ref)).toThrow();
    },
  );
});

describe('CliGitClient', () => {
  let root: string;
  let remote: string;
  const client = new CliGitClient(['file:']);

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'openfix-git-'));
    remote = path.join(root, 'remote.git');
    const seed = path.join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'init', '-q', '-b', 'main', seed);
    await writeFile(path.join(seed, 'app.txt'), 'hello\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-q', '-m', 'initial');
    git(seed, 'push', '-q', remote, 'main');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('refuses non-https urls by default', async () => {
    await expect(
      new CliGitClient().clone({
        url: `file://${remote}`,
        token: 't',
        branch: 'main',
        dir: path.join(root, 'nope'),
        depth: 1,
      }),
    ).rejects.toThrow('https');
  });

  it('clones, applies a patch, commits as OpenFix and force-pushes the work branch', async () => {
    const dir = path.join(root, 'clone');
    const { sha } = await client.clone({
      url: `file://${remote}`,
      token: 'secret-token',
      branch: 'main',
      dir,
      depth: 1,
    });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    const scratch = path.join(root, 'scratch');
    git(root, 'clone', '-q', `file://${remote}`, scratch);
    await writeFile(path.join(scratch, 'app.txt'), 'hello world\n');
    await writeFile(path.join(scratch, 'new.txt'), 'added\n');
    git(scratch, 'add', '-A');
    const patch = `${execFileSync('git', ['diff', '--cached', '--binary'], { cwd: scratch, encoding: 'utf8' })}`;

    await client.prepareBranch(dir, { branch: 'openfix/test', baseSha: sha });
    expect(await client.applyPatch(dir, '   ')).toBe(false);
    expect(await client.applyPatch(dir, patch)).toBe(true);

    const commit = await client.commit(dir, {
      message: 'fix: update greeting',
      authorName: 'OpenFix',
      authorEmail: 'openfix@users.noreply.github.com',
    });
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(
      await client.commit(dir, { message: 'again', authorName: 'a', authorEmail: 'a@b.c' }),
    ).toBeNull();

    await client.push({
      dir,
      url: `file://${remote}`,
      token: 'secret-token',
      branch: 'openfix/test',
    });
    expect(git(remote, 'log', '-1', '--format=%an <%ae>|%s', 'openfix/test')).toBe(
      'OpenFix <openfix@users.noreply.github.com>|fix: update greeting',
    );
    expect(git(remote, 'show', 'openfix/test:app.txt')).toBe('hello world');

    await client.push({
      dir,
      url: `file://${remote}`,
      token: 'secret-token',
      branch: 'openfix/test',
    });
    await client.remove(dir);
    await expect(readFile(path.join(dir, 'app.txt'))).rejects.toThrow();
  });

  it('removes a stale work tree state when preparing a branch again', async () => {
    const dir = path.join(root, 'clone2');
    const { sha } = await client.clone({
      url: `file://${remote}`,
      token: 'x',
      branch: 'main',
      dir,
      depth: 1,
    });
    await writeFile(path.join(dir, 'leftover.txt'), 'junk');
    await writeFile(path.join(dir, 'app.txt'), 'dirty');
    await client.prepareBranch(dir, { branch: 'openfix/again', baseSha: sha });
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it('never leaks the token in error messages', async () => {
    await expect(
      client.clone({
        url: `file://${path.join(root, 'missing.git')}`,
        token: 'secret-token',
        branch: 'main',
        dir: path.join(root, 'clone3'),
        depth: 1,
      }),
    ).rejects.toThrow(/git clone failed/);
    const error = await client
      .clone({
        url: `file://${path.join(root, 'missing.git')}`,
        token: 'secret-token',
        branch: 'main',
        dir: path.join(root, 'clone4'),
        depth: 1,
      })
      .catch((reason: unknown) => reason);
    expect(String(error)).not.toContain('secret-token');
  });
});
