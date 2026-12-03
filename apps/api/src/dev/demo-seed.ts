import type { FindingKind, Severity } from '@openfix/shared';
import type { Container } from '../container';
import { ingestSnapshot } from '../modules/findings/ingest';
import { FIX_JOB, type FixJobPayload } from '../modules/fixes/fix.service';
import type { RawFinding } from '../modules/sources/source';
import { sources } from '../platform/db/schema';

export const DEMO_ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery' };

function vulnerability(
  resource: string,
  id: string,
  severity: Severity,
  pkg: string,
  version: string,
  summary: string,
): RawFinding {
  return {
    resourceExternalId: resource,
    kind: 'vulnerability',
    fingerprint: `vulnerability:${resource}:${id}`,
    severity,
    title: `${id} in ${pkg} ${version}`,
    summary,
    details: { id, package: pkg, installed: version },
  };
}

function problem(
  resource: string,
  kind: Extract<FindingKind, 'deployment_failed'>,
  title: string,
  summary: string,
): RawFinding {
  return {
    resourceExternalId: resource,
    kind,
    fingerprint: `${kind}:${resource}`,
    severity: 'high',
    title,
    summary,
    details: {},
  };
}

export async function seedDemoData(container: Container): Promise<void> {
  const { auth, settings, notifications, setup, resources, findings, db, box, clock } = container;

  await auth.setupAdmin(DEMO_ADMIN.email, DEMO_ADMIN.password);
  await settings.setLlm({
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-5',
    maxTokens: 8192,
    temperature: 0.2,
    apiKey: 'sk-demo',
  });
  await notifications.create({
    name: 'Ops Discord',
    urls: ['discord://123456/abcdef'],
    events: [
      'finding.new',
      'fix.pr_created',
      'fix.failed',
      'fix.awaiting_approval',
      'check.failed',
    ],
    enabled: true,
  });
  await notifications.create({
    name: 'On-call mail',
    urls: ['mailto://user:pass@example.com'],
    events: ['check.failed', 'fix.failed'],
    enabled: true,
  });

  const [source] = await db
    .insert(sources)
    .values({
      type: 'coolify',
      name: 'Production',
      baseUrl: 'https://coolify.example.com',
      secret: box.seal('demo-token'),
      lastCheckAt: new Date(clock().getTime() - 12 * 60_000),
      lastCheckStatus: 'ok',
    })
    .returning();
  if (!source) throw new Error('Could not create the demo source');
  await setup.complete();

  await ingestSnapshot(db, clock, source.id, {
    scope: 'security',
    resourcesComplete: true,
    resources: [
      {
        externalId: 'shop',
        kind: 'application',
        name: 'shop-frontend',
        status: 'running:healthy',
        repoFullName: 'acme/shop',
        gitBranch: 'main',
      },
      {
        externalId: 'api',
        kind: 'application',
        name: 'orders-api',
        status: 'running:healthy',
        repoFullName: 'acme/api',
        gitBranch: 'main',
      },
      {
        externalId: 'proxy',
        kind: 'application',
        name: 'traefik-proxy',
        status: 'running:healthy',
      },
      { externalId: 'pg', kind: 'database', name: 'postgres-main', status: 'running:healthy' },
      { externalId: 'umami', kind: 'service', name: 'umami-analytics', status: 'running:healthy' },
    ],
    findings: [
      vulnerability(
        'shop',
        'CVE-2021-23337',
        'high',
        'lodash',
        '4.17.0',
        'Command injection via template.',
      ),
      vulnerability('shop', 'CVE-2020-8203', 'medium', 'lodash', '4.17.0', 'Prototype pollution.'),
      vulnerability('api', 'CVE-2024-4068', 'critical', 'braces', '3.0.2', 'Resource exhaustion.'),
      vulnerability(
        'api',
        'CVE-2023-26136',
        'medium',
        'tough-cookie',
        '4.0.0',
        'Prototype pollution.',
      ),
      vulnerability(
        'proxy',
        'CVE-2024-9143',
        'high',
        'openssl',
        '3.0.2',
        'Out-of-bounds memory access.',
      ),
      vulnerability('umami', 'CVE-2024-0001', 'low', 'busybox', '1.35', 'Minor issue.'),
      problem(
        'api',
        'deployment_failed',
        'Deployment failed for orders-api',
        'Build exited with code 1',
      ),
    ],
    coverage: { vulnerability: ['shop', 'api', 'proxy', 'umami', 'pg'] },
    warnings: [],
  });

  const proxy = (await resources.list()).find((resource) => resource.name === 'traefik-proxy');
  if (proxy)
    await resources.update(proxy.id, { excluded: true, excludeReason: 'managed by Coolify' });

  const open = await findings.list({ status: 'open', limit: 100 });
  const idsFor = (name: string): string[] =>
    open
      .filter((finding) => finding.resourceName === name && finding.kind === 'vulnerability')
      .map((finding) => finding.id);

  const executeQueuedRuns = async (): Promise<void> => {
    for (;;) {
      const job = await container.queue.claim([FIX_JOB]);
      if (!job) return;
      await container.fixes.execute(job.payload as FixJobPayload);
      await container.queue.complete(job.id);
    }
  };

  await container.fixes.start({ findingIds: idsFor('shop-frontend') }, 'manual');
  await executeQueuedRuns();

  const fixSettings = await settings.getFix();
  await settings.setFix({ ...fixSettings, createPr: false });
  await container.fixes.start({ findingIds: idsFor('orders-api') }, 'manual');
  await executeQueuedRuns();
  await settings.setFix(fixSettings);
}
