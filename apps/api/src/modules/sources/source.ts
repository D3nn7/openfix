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

export interface IssueSource {
  readonly type: SourceType;
  testConnection(): Promise<ConnectionInfo>;
  collect(scope: CheckScope): Promise<SourceSnapshot>;
}

export interface SourceCredentials {
  baseUrl: string;
  token: string;
}

export const SCOPE_KINDS: Record<CheckScope, FindingKind[]> = {
  health: ['deployment_failed', 'resource_unhealthy'],
  security: ['vulnerability'],
};
