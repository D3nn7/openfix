import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tarArguments, tarDirectory } from './fix.service';

function extract(archive: NodeJS.ReadableStream, target: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-x', '--no-same-owner', '-C', target], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    tar.on('error', reject);
    tar.on('close', resolve);
    archive.pipe(tar.stdin);
  });
}

describe('tarDirectory', () => {
  let source: string;
  let target: string;

  beforeAll(async () => {
    source = await mkdtemp(path.join(os.tmpdir(), 'openfix-tar-src-'));
    target = await mkdtemp(path.join(os.tmpdir(), 'openfix-tar-dst-'));
    await writeFile(path.join(source, 'a.txt'), 'hello');
  });

  afterAll(async () => {
    await rm(source, { recursive: true, force: true });
    await rm(target, { recursive: true, force: true });
  });

  it('keeps the archive intact when the consumer attaches late', async () => {
    const archive = tarDirectory(source);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await extract(archive, target)).toBe(0);
    expect(await readFile(path.join(target, 'a.txt'), 'utf8')).toBe('hello');
  });

  it('never archives extended attributes (macOS provenance breaks the Docker upload)', () => {
    expect(tarArguments('/tmp/x')).toContain('--no-xattrs');
  });

  it('fails the stream when the directory does not exist', async () => {
    const archive = tarDirectory(path.join(source, 'missing'));
    await expect(
      new Promise((resolve, reject) => {
        archive.on('error', reject);
        archive.on('end', resolve);
        archive.resume();
      }),
    ).rejects.toThrow(/tar failed/);
  });
});
