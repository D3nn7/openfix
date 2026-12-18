import { z } from 'zod';
import { HttpError, requestJson, type FetchFn } from '../../../platform/http/request';

const resourceSchema = z.looseObject({
  uuid: z.string(),
  name: z.string(),
  type: z.string(),
  status: z.string().nullish(),
});
export type CoolifyResource = z.infer<typeof resourceSchema>;

const applicationSchema = z.looseObject({
  uuid: z.string(),
  git_repository: z.string().nullish(),
  git_branch: z.string().nullish(),
  build_pack: z.string().nullish(),
  base_directory: z.string().nullish(),
  dockerfile_location: z.string().nullish(),
  docker_registry_image_name: z.string().nullish(),
  docker_registry_image_tag: z.string().nullish(),
  fqdn: z.string().nullish(),
});
export type CoolifyApplication = z.infer<typeof applicationSchema>;

/** Configuration of one application; every field is optional because Coolify versions differ. */
const applicationDetailSchema = z.looseObject({
  uuid: z.string(),
  name: z.string().nullish(),
  status: z.string().nullish(),
  fqdn: z.string().nullish(),
  git_repository: z.string().nullish(),
  git_branch: z.string().nullish(),
  build_pack: z.string().nullish(),
  base_directory: z.string().nullish(),
  publish_directory: z.string().nullish(),
  dockerfile_location: z.string().nullish(),
  docker_compose_location: z.string().nullish(),
  ports_exposes: z.string().nullish(),
  ports_mappings: z.string().nullish(),
  install_command: z.string().nullish(),
  build_command: z.string().nullish(),
  start_command: z.string().nullish(),
  health_check_enabled: z.boolean().nullish(),
  health_check_path: z.string().nullish(),
  health_check_port: z.union([z.string(), z.number()]).nullish(),
  health_check_method: z.string().nullish(),
  health_check_return_code: z.union([z.string(), z.number()]).nullish(),
  health_check_interval: z.union([z.string(), z.number()]).nullish(),
  health_check_timeout: z.union([z.string(), z.number()]).nullish(),
  health_check_retries: z.union([z.string(), z.number()]).nullish(),
  health_check_start_period: z.union([z.string(), z.number()]).nullish(),
  limits_memory: z.string().nullish(),
  limits_cpus: z.string().nullish(),
});
export type CoolifyApplicationDetail = z.infer<typeof applicationDetailSchema>;

/** Only the variable name and when it applies; the value never leaves this module. */
export interface CoolifyEnvName {
  name: string;
  buildTime: boolean;
}

const deploymentSchema = z.looseObject({
  deployment_uuid: z.string(),
  status: z.string(),
  commit: z.string().nullish(),
  commit_message: z.string().nullish(),
  logs: z.string().nullish(),
  created_at: z.string().nullish(),
  updated_at: z.string().nullish(),
  deployment_url: z.string().nullish(),
});
export type CoolifyDeployment = z.infer<typeof deploymentSchema>;

const securityStatusSchema = z.looseObject({
  status: z.string(),
  critical_count: z.number().nullish(),
  high_count: z.number().nullish(),
  medium_count: z.number().nullish(),
});

const vulnerabilityOverviewSchema = z.looseObject({
  resources: z.array(
    z.looseObject({
      uuid: z.string(),
      name: z.string(),
      type: z.string(),
      security: securityStatusSchema.nullish(),
    }),
  ),
});
export type CoolifyVulnerabilityOverview = z.infer<typeof vulnerabilityOverviewSchema>;

const vulnerabilityFindingSchema = z.looseObject({
  id: z.string(),
  display_id: z.string().nullish(),
  aliases: z.array(z.string()).nullish(),
  title: z.string().nullish(),
  severity: z.string(),
  package: z.string().nullish(),
  version: z.string().nullish(),
  package_type: z.string().nullish(),
  fixed_in: z.string().nullish(),
  state: z.string(),
  kev: z.boolean().nullish(),
  epss: z.number().nullish(),
  cvss_score: z.number().nullish(),
  advisory_url: z.string().nullish(),
  image_ref: z.string().nullish(),
  owner_uuid: z.string().nullish(),
});
export type CoolifyVulnerability = z.infer<typeof vulnerabilityFindingSchema>;

const vulnerabilityPageSchema = z.looseObject({
  findings: z.array(vulnerabilityFindingSchema).default([]),
  pagination: z
    .looseObject({ page: z.number(), per_page: z.number(), total: z.number() })
    .nullish(),
});

export interface CoolifyClientOptions {
  baseUrl: string;
  token: string;
  fetch: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export type VulnerabilityOwnerKind = 'application' | 'service' | 'database';

const OWNER_PATHS: Record<VulnerabilityOwnerKind, string> = {
  application: 'applications',
  service: 'services',
  database: 'databases',
};

export function normalizeCoolifyBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '').replace(/\/api(\/v1)?$/, '');
}

export class CoolifyClient {
  private readonly root: string;

  constructor(private readonly options: CoolifyClientOptions) {
    this.root = `${normalizeCoolifyBaseUrl(options.baseUrl)}/api/v1`;
  }

  async version(): Promise<string> {
    const response = await this.get<unknown>('/version');
    return typeof response === 'string' ? response.trim() : String(response);
  }

  async resources(): Promise<CoolifyResource[]> {
    return z.array(resourceSchema).parse(await this.get('/resources'));
  }

  async applications(): Promise<CoolifyApplication[]> {
    return z.array(applicationSchema).parse(await this.get('/applications'));
  }

  async application(uuid: string): Promise<CoolifyApplicationDetail> {
    return applicationDetailSchema.parse(
      await this.get(`/applications/${encodeURIComponent(uuid)}`),
    );
  }

  /** Names of the application's environment variables. Values are dropped right here. */
  async applicationEnvNames(uuid: string): Promise<CoolifyEnvName[]> {
    const payload = await this.get<unknown>(`/applications/${encodeURIComponent(uuid)}/envs`);
    const rows = z.array(z.looseObject({ key: z.string().nullish() })).parse(payload);
    const names: CoolifyEnvName[] = [];
    for (const row of rows) {
      const record = row as Record<string, unknown>;
      if (!row.key || record['is_preview'] === true) continue;
      names.push({
        name: row.key,
        buildTime: record['is_build_time'] === true || record['is_buildtime'] === true,
      });
    }
    return names;
  }

  async latestDeployment(applicationUuid: string): Promise<CoolifyDeployment | null> {
    const payload = await this.get(
      `/deployments/applications/${encodeURIComponent(applicationUuid)}`,
      {
        take: '1',
      },
    );
    const parsed = z
      .looseObject({ deployments: z.array(deploymentSchema).default([]) })
      .parse(payload);
    return parsed.deployments[0] ?? null;
  }

  async vulnerabilityOverview(): Promise<CoolifyVulnerabilityOverview> {
    return vulnerabilityOverviewSchema.parse(await this.get('/vulnerabilities'));
  }

  async vulnerabilities(
    kind: VulnerabilityOwnerKind,
    uuid: string,
    maxFindings = 2000,
  ): Promise<{ findings: CoolifyVulnerability[]; complete: boolean }> {
    const findings: CoolifyVulnerability[] = [];
    const perPage = 200;
    for (let page = 1; ; page += 1) {
      const payload = await this.get(
        `/${OWNER_PATHS[kind]}/${encodeURIComponent(uuid)}/vulnerabilities`,
        { page: String(page), per_page: String(perPage) },
      );
      const parsed = vulnerabilityPageSchema.parse(payload);
      findings.push(...parsed.findings);
      const total = parsed.pagination?.total ?? findings.length;
      if (findings.length >= total || parsed.findings.length === 0) {
        return { findings, complete: true };
      }
      if (findings.length >= maxFindings) return { findings, complete: false };
    }
  }

  private async get<T>(path: string, query?: Record<string, string>): Promise<T> {
    const url = new URL(`${this.root}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const response = await requestJson<T>({
      fetch: this.options.fetch,
      url: url.toString(),
      headers: { authorization: `Bearer ${this.options.token}` },
      timeoutMs: this.options.timeoutMs ?? 30_000,
      retries: 2,
      ...(this.options.sleep ? { sleep: this.options.sleep } : {}),
    });
    return response.json;
  }
}

export function describeCoolifyError(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 401) return 'Coolify rejected the API token (401)';
    if (error.status === 403) return 'The API token lacks the required permission (403)';
    if (error.status === 404)
      return 'Endpoint not found (404) - check the base URL and Coolify version';
    if (error.status === 429) return 'Coolify rate limit reached (429)';
    return `${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}
