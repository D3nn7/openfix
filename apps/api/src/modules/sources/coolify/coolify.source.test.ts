import { describe, expect, it } from 'vitest';
import { createFakeFetch, status } from '../../../test/fake-fetch';
import { CoolifyClient } from './coolify.client';
import { assessStatus, mapVulnerabilityFinding, parseGithubRepo } from './coolify.mapper';
import { CoolifySource } from './coolify.source';

const BASE = 'https://coolify.example.com';

function sourceWith(routes: Record<string, unknown>) {
  const fake = createFakeFetch(routes);
  const client = new CoolifyClient({
    baseUrl: BASE,
    token: 'tok',
    fetch: fake.fetch,
    sleep: async () => undefined,
  });
  return { source: new CoolifySource(client, 'github.com'), fake };
}

describe('parseGithubRepo', () => {
  it.each([
    ['owner/repo', 'owner/repo'],
    ['https://github.com/owner/repo.git', 'owner/repo'],
    ['github.com/owner/repo', 'owner/repo'],
    ['git@github.com:owner/repo.git', 'owner/repo'],
    ['https://gitlab.com/owner/repo', null],
    ['', null],
    [null, null],
  ])('parses %s', (input, expected) => {
    expect(parseGithubRepo(input)).toBe(expected);
  });
});

describe('assessStatus', () => {
  it.each([
    ['running:healthy', null],
    ['running:unknown', null],
    ['running:unhealthy', 'high'],
    ['exited', 'high'],
    ['exited:unhealthy', 'high'],
    ['degraded:unhealthy', 'high'],
    ['restarting', 'high'],
    ['starting', null],
    [undefined, null],
  ])('%s -> %s', (input, expected) => {
    expect(assessStatus(input)?.severity ?? null).toBe(expected);
  });
});

describe('mapVulnerabilityFinding', () => {
  const base = {
    id: 'GHSA-1',
    severity: 'high',
    state: 'fixed',
    package: 'lodash',
    version: '4.17.0',
  };

  it('skips ignored vulnerabilities', () => {
    expect(mapVulnerabilityFinding('app-1', { ...base, state: 'ignored' })).toBeNull();
  });

  it('builds a stable fingerprint and marks fix availability', () => {
    const fixed = mapVulnerabilityFinding('app-1', {
      ...base,
      fixed_in: '4.17.21',
      image_ref: 'node:20',
    });
    const again = mapVulnerabilityFinding('app-1', {
      ...base,
      fixed_in: '4.17.21',
      image_ref: 'node:20',
    });
    expect(fixed?.fingerprint).toBe(again?.fingerprint);
    expect(fixed?.details['fixAvailable']).toBe(true);
    expect(fixed?.summary).toContain('4.17.21');
    const noFix = mapVulnerabilityFinding('app-1', { ...base, state: 'no_fix' });
    expect(noFix?.details['fixAvailable']).toBe(false);
  });

  it('maps unknown severity to info', () => {
    expect(mapVulnerabilityFinding('app-1', { ...base, severity: 'unknown' })?.severity).toBe(
      'info',
    );
  });
});

describe('CoolifySource health scope', () => {
  const resources = [
    { uuid: 'app-1', name: 'web', type: 'application', status: 'running:healthy' },
    { uuid: 'app-2', name: 'api', type: 'application', status: 'exited:unhealthy' },
    { uuid: 'db-1', name: 'pg', type: 'standalone-postgresql', status: 'running:healthy' },
    { uuid: 'svc-1', name: 'plausible', type: 'service', status: 'running:unhealthy' },
    { uuid: 'x-1', name: 'weird', type: 'something-else', status: 'running' },
  ];
  const applications = [
    { uuid: 'app-1', git_repository: 'acme/web', git_branch: 'main', build_pack: 'nixpacks' },
    { uuid: 'app-2', git_repository: 'https://github.com/acme/api.git', git_branch: 'develop' },
  ];

  it('maps resources, repositories and status findings', async () => {
    const { source } = sourceWith({
      'GET /api/v1/resources': resources,
      'GET /api/v1/applications': applications,
      'GET /api/v1/deployments/applications/app-1': {
        count: 1,
        deployments: [{ deployment_uuid: 'd1', status: 'finished' }],
      },
      'GET /api/v1/deployments/applications/app-2': {
        count: 1,
        deployments: [
          {
            deployment_uuid: 'd2',
            status: 'failed',
            commit_message: 'bump deps',
            logs: 'x'.repeat(9000),
          },
        ],
      },
    });
    const snapshot = await source.collect('health');

    expect(snapshot.resources.map((resource) => resource.externalId).sort()).toEqual([
      'app-1',
      'app-2',
      'db-1',
      'svc-1',
    ]);
    expect(snapshot.resources.find((resource) => resource.externalId === 'app-2')).toMatchObject({
      repoFullName: 'acme/api',
      gitBranch: 'develop',
    });
    expect(
      snapshot.resources.find((resource) => resource.externalId === 'db-1')?.repoFullName,
    ).toBeNull();

    const kinds = snapshot.findings.map((finding) => finding.fingerprint).sort();
    expect(kinds).toEqual([
      'deployment_failed:app-2',
      'resource_unhealthy:app-2',
      'resource_unhealthy:svc-1',
    ]);
    const failed = snapshot.findings.find((finding) => finding.kind === 'deployment_failed');
    expect((failed?.details['logTail'] as string).length).toBe(8000);
    expect(snapshot.coverage.deployment_failed?.sort()).toEqual(['app-1', 'app-2']);
    expect(snapshot.resourcesComplete).toBe(true);
    expect(snapshot.warnings).toEqual([]);
  });

  it('does not claim coverage for deployments that are in flight or failed to load', async () => {
    const { source } = sourceWith({
      'GET /api/v1/resources': resources.slice(0, 2),
      'GET /api/v1/applications': applications,
      'GET /api/v1/deployments/applications/app-1': {
        count: 1,
        deployments: [{ deployment_uuid: 'd1', status: 'in_progress' }],
      },
      'GET /api/v1/deployments/applications/app-2': status(403),
    });
    const snapshot = await source.collect('health');
    expect(snapshot.coverage.deployment_failed).toEqual([]);
    expect(snapshot.warnings).toHaveLength(1);
    expect(snapshot.warnings[0]).toContain('api');
  });

  it('keeps going without repository data when /applications fails', async () => {
    const { source } = sourceWith({
      'GET /api/v1/resources': resources.slice(0, 1),
      'GET /api/v1/applications': status(500),
      'GET /api/v1/deployments/applications/app-1': { count: 0, deployments: [] },
    });
    const snapshot = await source.collect('health');
    expect(snapshot.resources[0]?.repoFullName).toBeUndefined();
    expect(snapshot.warnings[0]).toContain('applications');
  });

  it('fails the whole check when resources cannot be loaded', async () => {
    const { source } = sourceWith({ 'GET /api/v1/resources': status(401) });
    await expect(source.collect('health')).rejects.toThrow();
  });
});

describe('CoolifySource security scope', () => {
  const overview = {
    resources: [
      { uuid: 'app-1', name: 'web', type: 'application', security: { status: 'update_now' } },
      { uuid: 'app-2', name: 'api', type: 'application', security: { status: 'ok' } },
      { uuid: 'app-3', name: 'old', type: 'application', security: { status: 'not_checked' } },
      { uuid: 'db-1', name: 'pg', type: 'database', security: { status: 'no_fix' } },
    ],
  };

  it('fetches details for actionable resources and covers clean ones', async () => {
    const { source, fake } = sourceWith({
      'GET /api/v1/vulnerabilities': overview,
      'GET /api/v1/applications/app-1/vulnerabilities': {
        findings: [
          {
            id: 'CVE-1',
            severity: 'critical',
            state: 'fixed',
            package: 'openssl',
            version: '1.0',
            fixed_in: '1.1',
          },
          { id: 'CVE-2', severity: 'low', state: 'ignored', package: 'zlib', version: '1' },
        ],
        pagination: { page: 1, per_page: 200, total: 2 },
      },
      'GET /api/v1/databases/db-1/vulnerabilities': status(500),
    });
    const snapshot = await source.collect('security');

    expect(snapshot.findings).toHaveLength(1);
    expect(snapshot.findings[0]).toMatchObject({
      resourceExternalId: 'app-1',
      severity: 'critical',
    });
    expect(snapshot.coverage.vulnerability?.sort()).toEqual(['app-1', 'app-2']);
    expect(snapshot.resourcesComplete).toBe(false);
    expect(snapshot.warnings).toHaveLength(1);
    expect(fake.requests.some((request) => request.url.includes('app-3'))).toBe(false);
  });

  it('pages through large result sets', async () => {
    const page = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `CVE-${start + index}`,
        severity: 'medium',
        state: 'fixed',
        package: `pkg${start + index}`,
        version: '1',
      }));
    const fake = createFakeFetch({
      'GET /api/v1/vulnerabilities': { resources: [overview.resources[0]] },
    });
    fake.set('GET /api/v1/applications/app-1/vulnerabilities?page=1&per_page=200', {
      findings: page(0, 200),
      pagination: { page: 1, per_page: 200, total: 250 },
    });
    fake.set('GET /api/v1/applications/app-1/vulnerabilities?page=2&per_page=200', {
      findings: page(200, 50),
      pagination: { page: 2, per_page: 200, total: 250 },
    });
    const client = new CoolifyClient({ baseUrl: BASE, token: 't', fetch: fake.fetch });
    const snapshot = await new CoolifySource(client, 'github.com').collect('security');
    expect(snapshot.findings).toHaveLength(250);
    expect(snapshot.coverage.vulnerability).toEqual(['app-1']);
  });
});

describe('CoolifySource connection test', () => {
  it('reports version and resource count and sends the bearer token', async () => {
    const { source, fake } = sourceWith({
      'GET /api/v1/resources': [{ uuid: 'a', name: 'a', type: 'application', status: 'running' }],
      'GET /api/v1/version': 'v4.0.0-beta.400',
    });
    const info = await source.testConnection();
    expect(info).toEqual({ version: 'v4.0.0-beta.400', resourceCount: 1 });
    expect(fake.requests[0]?.headers['authorization']).toBe('Bearer tok');
  });

  it('accepts base URLs that already contain /api/v1', async () => {
    const fake = createFakeFetch({ 'GET /api/v1/resources': [] });
    const client = new CoolifyClient({ baseUrl: `${BASE}/api/v1/`, token: 't', fetch: fake.fetch });
    await client.resources();
    expect(fake.requests[0]?.url).toBe(`${BASE}/api/v1/resources`);
  });
});
