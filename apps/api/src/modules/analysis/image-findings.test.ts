import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Finding } from '@openfix/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasImageBuildConfig, splitImageFindings } from './image-findings';

const finding = (id: string, details: Record<string, unknown>): Finding =>
  ({ id, details }) as unknown as Finding;

describe('splitImageFindings', () => {
  const sudo = finding('1', {
    package: 'sudo',
    packageType: 'deb',
    installedVersion: '1.9.15',
    fixedIn: '1.9.16',
  });
  const node = finding('2', {
    package: 'node',
    packageType: 'binary',
    installedVersion: '22.11.0',
  });
  const lodash = finding('3', { package: 'lodash', packageType: 'npm' });
  const unknown = finding('4', { package: 'mystery' });

  it('judges system packages and runtimes of the image when the repository builds no image', () => {
    const { image, rest } = splitImageFindings([sudo, lodash, node, unknown], {
      hasImageBuildConfig: false,
    });
    expect(image.map((item) => item.finding.id)).toEqual(['1', '2']);
    expect(rest.map((item) => item.id)).toEqual(['3', '4']);
    expect(image[0]?.reason).toContain('sudo 1.9.15 is a deb package of the built image');
    expect(image[0]?.reason).toContain('(1.9.16)');
    expect(image[1]?.reason).not.toContain('()');
  });

  it('leaves everything to the agent when the repository has a Dockerfile', () => {
    const { image, rest } = splitImageFindings([sudo, lodash], { hasImageBuildConfig: true });
    expect(image).toEqual([]);
    expect(rest).toHaveLength(2);
  });

  it('keeps every reason within the verdict limit', () => {
    const long = finding('5', { package: 'x'.repeat(900), packageType: 'nix' });
    const { image } = splitImageFindings([long], { hasImageBuildConfig: false });
    expect(image[0]?.reason.length).toBeLessThanOrEqual(500);
  });
});

describe('hasImageBuildConfig', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'openfix-image-config-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('is false for a plain Node project', async () => {
    await writeFile(path.join(dir, 'package.json'), '{}');
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src', 'index.ts'), '');
    expect(await hasImageBuildConfig(dir)).toBe(false);
  });

  it.each(['Dockerfile', 'Dockerfile.prod', 'api.dockerfile', 'Containerfile', 'nixpacks.toml'])(
    'finds %s at the root',
    async (name) => {
      await writeFile(path.join(dir, name), '');
      expect(await hasImageBuildConfig(dir)).toBe(true);
    },
  );

  it('finds a Dockerfile in a subfolder but ignores node_modules and .git', async () => {
    await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(path.join(dir, 'node_modules', 'pkg', 'Dockerfile'), '');
    await mkdir(path.join(dir, '.git'));
    await writeFile(path.join(dir, '.git', 'Dockerfile'), '');
    expect(await hasImageBuildConfig(dir)).toBe(false);

    await mkdir(path.join(dir, 'apps', 'api'), { recursive: true });
    await writeFile(path.join(dir, 'apps', 'api', 'Dockerfile'), '');
    expect(await hasImageBuildConfig(dir)).toBe(true);
  });
});
