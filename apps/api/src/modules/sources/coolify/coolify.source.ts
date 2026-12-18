import type { FindingKind } from '@openfix/shared';
import { mapLimit } from '../../../platform/async';
import type {
  CheckScope,
  ConnectionInfo,
  DeploymentContext,
  DiscoveredResource,
  IssueSource,
  RawFinding,
  SourceSnapshot,
} from '../source';
import type {
  CoolifyApplication,
  CoolifyApplicationDetail,
  CoolifyClient,
  VulnerabilityOwnerKind,
} from './coolify.client';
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

  async describeDeployment(externalId: string): Promise<DeploymentContext | null> {
    const notes: string[] = [];
    let application: CoolifyApplicationDetail;
    try {
      application = await this.client.application(externalId);
    } catch (error) {
      notes.push(`Application configuration unavailable: ${describeCoolifyError(error)}`);
      return {
        platform: 'Coolify',
        application: externalId,
        facts: [],
        environmentVariables: [],
        lastDeployment: null,
        notes,
      };
    }
    const environmentVariables = await this.client
      .applicationEnvNames(externalId)
      .catch((error) => {
        notes.push(`Environment variable names unavailable: ${describeCoolifyError(error)}`);
        return [];
      });
    const deployment = await this.client.latestDeployment(externalId).catch((error) => {
      notes.push(`Latest deployment unavailable: ${describeCoolifyError(error)}`);
      return null;
    });
    return {
      platform: 'Coolify',
      application: application.name ?? externalId,
      facts: applicationFacts(application),
      environmentVariables,
      lastDeployment: deployment
        ? {
            status: deployment.status,
            commit: deployment.commit ?? null,
            at: deployment.updated_at ?? deployment.created_at ?? null,
          }
        : null,
      notes,
    };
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

const FACT_LABELS: Array<[keyof CoolifyApplicationDetail, string]> = [
  ['build_pack', 'Build pack'],
  ['git_repository', 'Repository'],
  ['git_branch', 'Branch'],
  ['base_directory', 'Base directory'],
  ['publish_directory', 'Publish directory'],
  ['dockerfile_location', 'Dockerfile location'],
  ['docker_compose_location', 'Compose file location'],
  ['ports_exposes', 'Exposed ports'],
  ['ports_mappings', 'Port mappings'],
  ['install_command', 'Install command'],
  ['build_command', 'Build command'],
  ['start_command', 'Start command'],
  ['fqdn', 'Domains'],
  ['health_check_enabled', 'Health check enabled'],
  ['health_check_method', 'Health check method'],
  ['health_check_path', 'Health check path'],
  ['health_check_port', 'Health check port'],
  ['health_check_return_code', 'Health check expected status'],
  ['health_check_interval', 'Health check interval (s)'],
  ['health_check_timeout', 'Health check timeout (s)'],
  ['health_check_retries', 'Health check retries'],
  ['health_check_start_period', 'Health check start period (s)'],
  ['limits_memory', 'Memory limit'],
  ['limits_cpus', 'CPU limit'],
];

const MAX_FACT_CHARS = 300;

export function applicationFacts(
  application: CoolifyApplicationDetail,
): Array<{ label: string; value: string }> {
  const facts: Array<{ label: string; value: string }> = [];
  for (const [key, label] of FACT_LABELS) {
    const value = application[key];
    if (value === null || value === undefined || value === '') continue;
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (text) facts.push({ label, value: text.slice(0, MAX_FACT_CHARS) });
  }
  return facts;
}

function isOwnerKind(value: string): value is VulnerabilityOwnerKind {
  return value === 'application' || value === 'service' || value === 'database';
}
