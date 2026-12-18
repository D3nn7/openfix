import path from 'node:path';
import type { SourceType } from '@openfix/shared';
import type { AppConfig } from './config/env';
import { AnalysisRepo } from './modules/analysis/analysis.repo';
import { AnalysisService } from './modules/analysis/analysis.service';
import { AuthService } from './modules/auth/auth.service';
import { CheckService } from './modules/checks/check.service';
import { CheckScheduler } from './modules/checks/scheduler';
import { DashboardService } from './modules/dashboard/dashboard.service';
import { AssessmentsRepo } from './modules/findings/assessments.repo';
import { FindingsService } from './modules/findings/findings.service';
import { ResourcesService } from './modules/findings/resources.service';
import { AutofixService } from './modules/fixes/autofix.service';
import { FixService } from './modules/fixes/fix.service';
import { CliGitClient, type GitClient } from './modules/fixes/git.client';
import { RunsRepo } from './modules/fixes/runs.repo';
import { GithubApi } from './modules/github/github.client';
import { GithubService } from './modules/github/github.service';
import { ImageCheckService } from './modules/images/image-check.service';
import { LlmService } from './modules/llm/llm.service';
import { AppriseClient, type NotificationTransport } from './modules/notifications/apprise.client';
import { NotificationService } from './modules/notifications/notifications.service';
import { DockerSandboxRuntime } from './modules/sandbox/docker.runtime';
import type { DockerTestRunner } from './modules/sandbox/docker-test';
import { DockerodeTestRunner } from './modules/sandbox/docker-test.runner';
import type { SandboxRuntime } from './modules/sandbox/sandbox.runtime';
import { SettingsService } from './modules/settings/settings.service';
import { ExternalSkillsRepo } from './modules/skills/external-skills.repo';
import { ExternalSkillsService } from './modules/skills/external-skills.service';
import { GithubSkillFetcher, type SkillFetcher } from './modules/skills/skill-fetcher';
import { SkillsService } from './modules/skills/skills.service';
import { SetupService } from './modules/setup/setup.service';
import { SourceRegistry, type SourceFactory } from './modules/sources/registry';
import { SourcesService } from './modules/sources/sources.service';
import { systemClock, type Clock } from './platform/clock';
import type { SecretBox } from './platform/crypto/secretbox';
import type { Database } from './platform/db/client';
import type { FetchFn } from './platform/http/request';
import { JobQueue } from './platform/jobs/queue';
import type { Logger } from './platform/logger';
import {
  AdvisoryService,
  OsvAdvisoryLookup,
  type AdvisoryLookup,
} from './modules/findings/advisory.service';
import { ExportService } from './modules/developer/export.service';
import { SettingsStore } from './platform/settings/settings.store';

export interface ContainerDeps {
  config: AppConfig;
  logger: Logger;
  db: Database;
  box: SecretBox;
  clock?: Clock;
  fetch?: FetchFn;
  transport?: NotificationTransport;
  advisoryLookup?: AdvisoryLookup;
  sourceFactories?: Partial<Record<SourceType, SourceFactory>>;
  runtime?: SandboxRuntime;
  /** Overrides the Docker test runner; pass `null` to disable Docker testing. */
  dockerTest?: DockerTestRunner | null;
  /** Overrides the GitHub reader for external skills (tests). */
  skillFetcher?: SkillFetcher;
  git?: GitClient;
}

export interface Container {
  config: AppConfig;
  logger: Logger;
  clock: Clock;
  db: Database;
  box: SecretBox;
  fetch: FetchFn;
  store: SettingsStore;
  settings: SettingsService;
  auth: AuthService;
  setup: SetupService;
  queue: JobQueue;
  llm: LlmService;
  notifications: NotificationService;
  github: GithubService;
  sources: SourcesService;
  findings: FindingsService;
  advisories: AdvisoryService;
  resources: ResourcesService;
  assessments: AssessmentsRepo;
  analysisRepo: AnalysisRepo;
  analysis: AnalysisService;
  images: ImageCheckService;
  checks: CheckService;
  scheduler: CheckScheduler;
  runtime: SandboxRuntime;
  runs: RunsRepo;
  skills: SkillsService;
  externalSkills: ExternalSkillsService;
  fixes: FixService;
  autofix: AutofixService;
  dashboard: DashboardService;
  developer: ExportService;
}

export function createContainer(deps: ContainerDeps): Container {
  const { config, logger, db, box } = deps;
  const clock = deps.clock ?? systemClock;
  const fetchFn = deps.fetch ?? fetch;
  const store = new SettingsStore(db, box);
  const settings = new SettingsService(store, {
    developerForced: config.env.OPENFIX_DEVELOPER_MODE,
  });
  const auth = new AuthService(db, clock);
  const queue = new JobQueue(db, clock);
  const notifications = new NotificationService(
    db,
    box,
    deps.transport ?? new AppriseClient(config.env.APPRISE_URL, fetchFn),
    config.appOrigin,
    logger,
  );
  const github = new GithubService(
    store,
    new GithubApi(config.env.GITHUB_API_URL, fetchFn, clock),
    config,
    clock,
    logger,
  );
  const registry = new SourceRegistry(
    { fetch: fetchFn, githubHost: new URL(config.env.GITHUB_WEB_URL).host },
    deps.sourceFactories,
  );
  const sources = new SourcesService(db, box, registry);
  const findings = new FindingsService(db, clock, settings);
  const advisories = new AdvisoryService(
    findings,
    deps.advisoryLookup ?? new OsvAdvisoryLookup(fetchFn),
    clock,
    logger,
  );
  const assessments = new AssessmentsRepo(db, clock);
  const analysisRepo = new AnalysisRepo(db, clock);
  const resources = new ResourcesService(db, github, settings, settings, analysisRepo);
  const images = new ImageCheckService(db, clock, logger, settings, github, github);
  const checks = new CheckService(db, clock, logger, sources, findings, notifications, settings);
  const llm = new LlmService(settings, fetchFn);
  const runtime =
    deps.runtime ??
    new DockerSandboxRuntime({
      host: config.env.DOCKER_PROXY_HOST,
      port: config.env.DOCKER_PROXY_PORT,
    });
  const dockerTest =
    deps.dockerTest === null
      ? undefined
      : (deps.dockerTest ??
        new DockerodeTestRunner(
          { host: config.env.DOCKER_PROXY_HOST, port: config.env.DOCKER_PROXY_PORT },
          { probeImage: config.env.SANDBOX_IMAGE },
        ));
  const runs = new RunsRepo(db, clock);
  const externalSkills = new ExternalSkillsService(
    new ExternalSkillsRepo(db),
    deps.skillFetcher ?? new GithubSkillFetcher(config.env.GITHUB_API_URL, fetchFn),
    notifications,
    clock,
    logger,
    config.env.GITHUB_WEB_URL,
  );
  const skills = new SkillsService(externalSkills);
  const git = deps.git ?? new CliGitClient();
  const fixes = new FixService({
    config,
    clock,
    logger,
    settings,
    github,
    llm,
    runtime,
    git,
    notifications,
    queue,
    findings,
    resources,
    runs,
    assessments,
    analyses: analysisRepo,
    dataDir: path.resolve(config.env.DATA_DIR),
    skills,
    deployment: sources,
    ...(dockerTest ? { dockerTest } : {}),
  });
  const autofix = new AutofixService(
    clock,
    logger,
    settings,
    store,
    findings,
    resources,
    github,
    runs,
    fixes,
    notifications,
  );
  const analysis = new AnalysisService({
    config,
    clock,
    logger,
    settings,
    github,
    llm,
    runtime,
    git,
    queue,
    findings,
    resources,
    repo: analysisRepo,
    assessments,
    skills,
    dataDir: path.resolve(config.env.DATA_DIR),
  });
  checks.onIngested(async () => {
    await analysis.evaluate();
    await autofix.evaluate();
  });

  return {
    config,
    logger,
    clock,
    db,
    box,
    fetch: fetchFn,
    store,
    settings,
    auth,
    setup: new SetupService(db, store, settings, auth),
    queue,
    llm,
    notifications,
    github,
    sources,
    findings,
    advisories,
    resources,
    assessments,
    analysisRepo,
    analysis,
    images,
    checks,
    scheduler: new CheckScheduler(clock, sources, settings, queue, logger),
    runtime,
    runs,
    skills,
    externalSkills,
    fixes,
    autofix,
    developer: new ExportService({
      clock,
      settings,
      runs,
      analyses: analysisRepo,
      assessments,
      findings,
      resources,
    }),
    dashboard: new DashboardService(
      db,
      clock,
      store,
      findings,
      runs,
      settings,
      github,
      notifications,
      runtime,
      images,
    ),
  };
}
