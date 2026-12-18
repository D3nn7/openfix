import type { FindingKind, ResourceKind, Severity, SourceType } from '@openfix/shared';

export type CheckScope = 'health' | 'security';

export interface DiscoveredResource {
  externalId: string;
  kind: ResourceKind;
  name: string;
  status?: string;
  repoFullName?: string | null;
  gitBranch?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RawFinding {
  resourceExternalId: string;
  kind: FindingKind;
  fingerprint: string;
  severity: Severity;
  title: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface SourceSnapshot {
  scope: CheckScope;
  resources: DiscoveredResource[];
  resourcesComplete: boolean;
  findings: RawFinding[];
  coverage: Partial<Record<FindingKind, string[]>>;
  warnings: string[];
}

export interface ConnectionInfo {
  version: string | null;
  resourceCount: number | null;
}

/** How one resource is configured and deployed. Names and settings only, never secret values. */
export interface DeploymentContext {
  platform: string;
  application: string;
  facts: Array<{ label: string; value: string }>;
  environmentVariables: Array<{ name: string; buildTime: boolean }>;
  lastDeployment: { status: string; commit: string | null; at: string | null } | null;
  /** Things that could not be read (permissions, older platform version). */
  notes: string[];
}

export interface IssueSource {
  readonly type: SourceType;
  testConnection(): Promise<ConnectionInfo>;
  collect(scope: CheckScope): Promise<SourceSnapshot>;
  /** Optional: describe how a resource is deployed, so fixes can take the deployment into account. */
  describeDeployment?(externalId: string): Promise<DeploymentContext | null>;
}

export interface SourceCredentials {
  baseUrl: string;
  token: string;
}

export const SCOPE_KINDS: Record<CheckScope, FindingKind[]> = {
  health: ['deployment_failed', 'resource_unhealthy'],
  security: ['vulnerability'],
};
