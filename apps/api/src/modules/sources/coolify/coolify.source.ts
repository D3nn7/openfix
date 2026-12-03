import type { FindingKind } from '@openfix/shared';
import { mapLimit } from '../../../platform/async';
import type {
  CheckScope,
  ConnectionInfo,
  DiscoveredResource,
  IssueSource,
  RawFinding,
  SourceSnapshot,
} from '../source';
import type { CoolifyApplication, CoolifyClient, VulnerabilityOwnerKind } from './coolify.client';
import { describeCoolifyError } from './coolify.client';
import {
  mapDeploymentFinding,
  mapResourceKind,
  mapResources,
  mapStatusFinding,
  mapVulnerabilityFinding,
} from './coolify.mapper';

const CONCURRENCY = 5;
const IN_FLIGHT = new Set(['in_progress', 'queued']);
const ACTIONABLE_SECURITY = new Set(['update_now', 'update_available', 'no_fix']);
const CLEAN_SECURITY = new Set(['ok']);

export class CoolifySource implements IssueSource {
  readonly type = 'coolify' as const;

  constructor(
    private readonly client: CoolifyClient,
    private readonly githubHost: string,
  ) {}

  async testConnection(): Promise<ConnectionInfo> {
    const resources = await this.client.resources();
    const version = await this.client.version().catch(() => null);
    return { version, resourceCount: resources.length };
  }

  collect(scope: CheckScope): Promise<SourceSnapshot> {
    return scope === 'health' ? this.collectHealth() : this.collectSecurity();
  }

  private async collectHealth(): Promise<SourceSnapshot> {
    const warnings: string[] = [];
    const rawResources = await this.client.resources();
    let applications: CoolifyApplication[] | null = null;
    try {
      applications = await this.client.applications();
    } catch (error) {
      warnings.push(`Could not load applications: ${describeCoolifyError(error)}`);
    }
    const resources = mapResources(rawResources, applications, this.githubHost);

    const findings: RawFinding[] = [];
    const coverage: Partial<Record<FindingKind, string[]>> = {
      resource_unhealthy: resources.map((resource) => resource.externalId),
      deployment_failed: [],
    };
    for (const resource of resources) {
      const finding = mapStatusFinding(resource);
      if (finding) findings.push(finding);
    }

    const apps = resources.filter((resource) => resource.kind === 'application');
    await mapLimit(apps, CONCURRENCY, async (resource) => {
      try {
        const deployment = await this.client.latestDeployment(resource.externalId);
        if (deployment && IN_FLIGHT.has(deployment.status.toLowerCase())) return;
        coverage.deployment_failed?.push(resource.externalId);
        const finding = mapDeploymentFinding(resource, deployment);
        if (finding) findings.push(finding);
      } catch (error) {
        warnings.push(`Deployments of ${resource.name}: ${describeCoolifyError(error)}`);
      }
    });

    return { scope: 'health', resources, resourcesComplete: true, findings, coverage, warnings };
  }

  private async collectSecurity(): Promise<SourceSnapshot> {
    const warnings: string[] = [];
    const overview = await this.client.vulnerabilityOverview();
    const resources: DiscoveredResource[] = [];
    const findings: RawFinding[] = [];
    const covered: string[] = [];
    const targets: Array<{ uuid: string; name: string; kind: VulnerabilityOwnerKind }> = [];

    for (const entry of overview.resources) {
      const kind = mapResourceKind(entry.type) ?? (isOwnerKind(entry.type) ? entry.type : null);
      if (!kind) continue;
      resources.push({ externalId: entry.uuid, kind, name: entry.name });
      const status = entry.security?.status;
      if (status && CLEAN_SECURITY.has(status)) covered.push(entry.uuid);
      else if (status && ACTIONABLE_SECURITY.has(status))
        targets.push({ uuid: entry.uuid, name: entry.name, kind });
    }

    await mapLimit(targets, CONCURRENCY, async (target) => {
      try {
        const result = await this.client.vulnerabilities(target.kind, target.uuid);
        for (const vulnerability of result.findings) {
          const finding = mapVulnerabilityFinding(target.uuid, vulnerability);
          if (finding) findings.push(finding);
        }
        if (result.complete) covered.push(target.uuid);
        else warnings.push(`Vulnerabilities of ${target.name} were truncated`);
      } catch (error) {
        warnings.push(`Vulnerabilities of ${target.name}: ${describeCoolifyError(error)}`);
      }
    });

    return {
      scope: 'security',
      resources,
      resourcesComplete: false,
      findings,
      coverage: { vulnerability: covered },
      warnings,
    };
  }
}

function isOwnerKind(value: string): value is VulnerabilityOwnerKind {
  return value === 'application' || value === 'service' || value === 'database';
}
