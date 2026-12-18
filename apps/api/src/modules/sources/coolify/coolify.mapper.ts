import type { ResourceKind, Severity } from '@openfix/shared';
import type { DiscoveredResource, RawFinding } from '../source';
import type {
  CoolifyApplication,
  CoolifyDeployment,
  CoolifyResource,
  CoolifyVulnerability,
} from './coolify.client';

export function mapResourceKind(type: string): ResourceKind | null {
  if (type === 'application') return 'application';
  if (type === 'service') return 'service';
  if (type.startsWith('standalone-')) return 'database';
  return null;
}

export function parseGithubRepo(
  raw: string | null | undefined,
  githubHost = 'github.com',
): string | null {
  if (!raw) return null;
  const value = raw.trim();
  const patterns = [
    new RegExp(
      `^(?:https?://)?(?:[^@/]+@)?${escapeRegex(githubHost)}[/:]([\\w.-]+)/([\\w.-]+?)(?:\\.git)?/?$`,
      'i',
    ),
    new RegExp(`^git@${escapeRegex(githubHost)}:([\\w.-]+)/([\\w.-]+?)(?:\\.git)?$`, 'i'),
    /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match?.[1] && match[2]) return `${match[1]}/${match[2]}`;
  }
  return null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function mapResources(
  resources: CoolifyResource[],
  applications: CoolifyApplication[] | null,
  githubHost: string,
): DiscoveredResource[] {
  const appsByUuid = new Map((applications ?? []).map((app) => [app.uuid, app]));
  const mapped: DiscoveredResource[] = [];
  for (const resource of resources) {
    const kind = mapResourceKind(resource.type);
    if (!kind) continue;
    const discovered: DiscoveredResource = {
      externalId: resource.uuid,
      kind,
      name: resource.name,
      status: resource.status ?? 'unknown',
      metadata: { type: resource.type },
    };
    const app = kind === 'application' ? appsByUuid.get(resource.uuid) : undefined;
    if (app) {
      discovered.repoFullName = parseGithubRepo(app.git_repository, githubHost);
      discovered.gitBranch = app.git_branch ?? null;
      discovered.metadata = {
        ...discovered.metadata,
        buildPack: app.build_pack ?? null,
        baseDirectory: app.base_directory ?? null,
        dockerfileLocation: app.dockerfile_location ?? null,
        dockerImage: app.docker_registry_image_name
          ? `${app.docker_registry_image_name}${app.docker_registry_image_tag ? `:${app.docker_registry_image_tag}` : ''}`
          : null,
        fqdn: app.fqdn ?? null,
      };
    } else if (kind !== 'application') {
      discovered.repoFullName = null;
      discovered.gitBranch = null;
    }
    mapped.push(discovered);
  }
  return mapped;
}

interface StatusAssessment {
  severity: Severity;
  label: string;
}

export function assessStatus(status: string | null | undefined): StatusAssessment | null {
  if (!status) return null;
  const [base, health] = status.toLowerCase().split(':');
  if (base === 'running') {
    return health === 'unhealthy' ? { severity: 'high', label: 'Running but unhealthy' } : null;
  }
  if (base === 'exited') return { severity: 'high', label: 'Stopped / exited' };
  if (base === 'degraded') return { severity: 'high', label: 'Degraded' };
  if (base === 'restarting') return { severity: 'high', label: 'Restart loop' };
  return null;
}

export function mapStatusFinding(resource: DiscoveredResource): RawFinding | null {
  const assessment = assessStatus(resource.status);
  if (!assessment) return null;
  return {
    resourceExternalId: resource.externalId,
    kind: 'resource_unhealthy',
    fingerprint: `resource_unhealthy:${resource.externalId}`,
    severity: assessment.severity,
    title: `${resource.name} is ${assessment.label.toLowerCase()}`,
    summary: `Coolify reports status "${resource.status}".`,
    details: { status: resource.status, resourceKind: resource.kind },
  };
}

const LOG_TAIL_CHARS = 8000;

export function mapDeploymentFinding(
  resource: DiscoveredResource,
  deployment: CoolifyDeployment | null,
): RawFinding | null {
  if (!deployment || deployment.status.toLowerCase() !== 'failed') return null;
  const logs = deployment.logs ?? '';
  return {
    resourceExternalId: resource.externalId,
    kind: 'deployment_failed',
    fingerprint: `deployment_failed:${resource.externalId}`,
    severity: 'high',
    title: `Deployment of ${resource.name} failed`,
    summary:
      deployment.commit_message?.split('\n')[0]?.slice(0, 200) ?? 'Latest deployment failed.',
    details: {
      deploymentUuid: deployment.deployment_uuid,
      commit: deployment.commit ?? null,
      commitMessage: deployment.commit_message ?? null,
      failedAt: deployment.updated_at ?? deployment.created_at ?? null,
      deploymentUrl: deployment.deployment_url ?? null,
      logTail: logs.length > LOG_TAIL_CHARS ? logs.slice(-LOG_TAIL_CHARS) : logs,
    },
  };
}

const SEVERITY_MAP: Record<string, Severity> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

export function mapSeverity(value: string): Severity {
  return SEVERITY_MAP[value.toLowerCase()] ?? 'info';
}

export function mapVulnerabilityFinding(
  resourceExternalId: string,
  vulnerability: CoolifyVulnerability,
): RawFinding | null {
  if (vulnerability.state === 'ignored') return null;
  const identifier = vulnerability.display_id ?? vulnerability.id;
  const pkg = vulnerability.package ?? 'unknown package';
  const fixAvailable = vulnerability.state === 'fixed';
  return {
    resourceExternalId,
    kind: 'vulnerability',
    fingerprint: [
      'vulnerability',
      resourceExternalId,
      identifier,
      pkg,
      vulnerability.version ?? '',
      vulnerability.image_ref ?? '',
    ].join(':'),
    severity: mapSeverity(vulnerability.severity),
    title: `${identifier} in ${pkg}${vulnerability.version ? ` ${vulnerability.version}` : ''}`,
    summary: fixAvailable
      ? `Fixed in ${vulnerability.fixed_in ?? 'a newer version'}.`
      : 'No upstream fix available yet.',
    details: {
      vulnerabilityId: identifier,
      aliases: vulnerability.aliases ?? [],
      advisoryTitle: vulnerability.title ?? null,
      package: pkg,
      packageType: vulnerability.package_type ?? null,
      installedVersion: vulnerability.version ?? null,
      fixedIn: vulnerability.fixed_in ?? null,
      fixAvailable,
      image: vulnerability.image_ref ?? null,
      knownExploited: vulnerability.kev ?? false,
      epss: vulnerability.epss ?? null,
      cvss: vulnerability.cvss_score ?? null,
      advisoryUrl: vulnerability.advisory_url ?? null,
    },
  };
}
