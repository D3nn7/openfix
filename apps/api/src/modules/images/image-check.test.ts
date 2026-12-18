import { describe, expect, it } from 'vitest';
import {
  buildInfoOf,
  dockerfileCandidates,
  evaluateDockerfile,
  evaluateWithoutDockerfile,
  readImageCheck,
} from './image-check';

const REGISTRY = 'dhi.io';

describe('evaluateDockerfile', () => {
  it('is hardened when every base image comes from the registry', () => {
    const result = evaluateDockerfile(
      'FROM dhi.io/node:22-dev AS build\nFROM dhi.io/node:22\n',
      REGISTRY,
      'Dockerfile',
    );
    expect(result.status).toBe('hardened');
    expect(result.images.every((image) => image.hardened)).toBe(true);
  });

  it('is partial when only the deployed image is hardened', () => {
    const result = evaluateDockerfile(
      'FROM node:22 AS build\nFROM dhi.io/node:22\n',
      REGISTRY,
      'Dockerfile',
    );
    expect(result.status).toBe('partial');
  });

  it('is standard when the deployed image is not hardened, whatever the build stage uses', () => {
    const result = evaluateDockerfile(
      'FROM dhi.io/node:22-dev AS build\nFROM node:22-slim\n',
      REGISTRY,
      'Dockerfile',
    );
    expect(result.status).toBe('standard');
  });

  it('is unknown when the base image cannot be resolved', () => {
    const result = evaluateDockerfile('ARG BASE\nFROM $BASE\n', REGISTRY, 'Dockerfile');
    expect(result).toMatchObject({ status: 'unknown', source: 'Dockerfile' });
    expect(result.note).toContain('build argument');
  });
});

describe('build information', () => {
  it('reads the Coolify metadata defensively', () => {
    expect(
      buildInfoOf({ buildPack: 'Dockerfile', dockerfileLocation: ' /docker/App.Dockerfile ' }),
    ).toEqual({
      buildPack: 'dockerfile',
      dockerfileLocation: '/docker/App.Dockerfile',
      baseDirectory: null,
      dockerImage: null,
    });
    expect(buildInfoOf({ buildPack: 7 }).buildPack).toBeNull();
  });

  it('builds the Dockerfile path from base directory and location', () => {
    const base = { buildPack: 'dockerfile', dockerImage: null };
    expect(
      dockerfileCandidates({ ...base, baseDirectory: '/', dockerfileLocation: '/Dockerfile' }),
    ).toEqual(['Dockerfile']);
    expect(
      dockerfileCandidates({
        ...base,
        baseDirectory: '/apps/web',
        dockerfileLocation: '/Dockerfile.prod',
      }),
    ).toEqual(['apps/web/Dockerfile.prod']);
    expect(
      dockerfileCandidates({ ...base, baseDirectory: '/api', dockerfileLocation: null }),
    ).toEqual(['api/Dockerfile', 'Dockerfile']);
    expect(
      dockerfileCandidates({ ...base, baseDirectory: '/../../etc', dockerfileLocation: '/passwd' }),
    ).toEqual(['etc/passwd']);
  });

  it('judges Docker image applications and explains builds without a Dockerfile', () => {
    const info = { buildPack: 'dockerimage', dockerfileLocation: null, baseDirectory: null };
    expect(
      evaluateWithoutDockerfile({ ...info, dockerImage: 'dhi.io/nginx:1.29' }, REGISTRY)?.status,
    ).toBe('hardened');
    expect(
      evaluateWithoutDockerfile({ ...info, dockerImage: 'nginx:1.29' }, REGISTRY)?.status,
    ).toBe('standard');
    expect(evaluateWithoutDockerfile({ ...info, dockerImage: null }, REGISTRY)?.status).toBe(
      'unknown',
    );
    expect(
      evaluateWithoutDockerfile({ ...info, buildPack: 'nixpacks', dockerImage: null }, REGISTRY)
        ?.note,
    ).toContain('no Dockerfile');
    expect(
      evaluateWithoutDockerfile({ ...info, buildPack: 'dockerfile', dockerImage: null }, REGISTRY),
    ).toBeNull();
    expect(
      evaluateWithoutDockerfile({ ...info, buildPack: null, dockerImage: null }, REGISTRY),
    ).toBeNull();
  });
});

describe('readImageCheck', () => {
  const check = {
    status: 'hardened',
    registry: 'dhi.io',
    images: [],
    source: 'Dockerfile',
    note: null,
    checkedAt: new Date().toISOString(),
  };

  it('only returns a check that was made against the registry in use', () => {
    expect(readImageCheck({ imageCheck: check }, 'dhi.io')?.status).toBe('hardened');
    expect(readImageCheck({ imageCheck: check }, 'cgr.dev')).toBeNull();
    expect(readImageCheck({ imageCheck: check }, null)).toBeNull();
    expect(readImageCheck({ imageCheck: { status: 'bogus' } }, 'dhi.io')).toBeNull();
    expect(readImageCheck({}, 'dhi.io')).toBeNull();
  });
});
