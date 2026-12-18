import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import {
  MAX_FINDINGS_PER_RUN,
  PLATFORM_AUTHORS,
  SEVERITIES,
  devTraceSchema,
  isRunActive,
  latestReadiness,
  type BulkRunInput,
  type BulkRunResult,
  type CreateRunInput,
  type DevTrace,
  type Finding,
  type FixSettings,
  type Run,
  type RunDiff,
  type RunEvent,
  type RunEventRecord,
  type RunStatus,
  type SandboxEntry,
  type UnfixedFinding,
} from '@openfix/shared';
import type { AppConfig } from '../../config/env';
import type { AnalysisRepo } from '../analysis/analysis.repo';
import type { Clock } from '../../platform/clock';
import { AppError, badRequest, conflict, errorMessage } from '../../platform/errors';
import type { JobQueue } from '../../platform/jobs/queue';
import type { Logger } from '../../platform/logger';
import { DEV_TRACE_KEY, MAX_RUN_TRACES, buildTrace } from '../developer/trace';
import type { AssessmentsRepo } from '../findings/assessments.repo';
import type { FindingsService } from '../findings/findings.service';
import {
  assessFixability,
  type RepoAccess,
  type ResourcesService,
} from '../findings/resources.service';
import type { GithubPort } from '../github/github.service';
import { readImageCheck } from '../images/image-check';
import type { LlmService } from '../llm/llm.service';
import type { NotificationEmitter } from '../notifications/notifications.service';
import type { RunBrief } from '../notifications/formatters';
import type { DockerTestRunner } from '../sandbox/docker-test';
import { WORKSPACE, type SandboxRuntime } from '../sandbox/sandbox.runtime';
import { describeCatalog } from '../skills/skill';
import type { SkillsService } from '../skills/skills.service';
import type { SettingsService } from '../settings/settings.service';
import { runCrew, type CrewOutcome } from './crew';
import { OPENFIX_AUTHOR } from './conversation';
import {
  contextArchive,
  renderDeploymentContext,
  type DeploymentContextProvider,
} from './deployment-context';
import { createDockerTesting } from './docker-tools';
import type { GitClient } from './git.client';
import {
  buildPullRequestBody,
  buildTaskPrompt,
  coordinatorRules,
  platformRules,
  rankFindings,
  workerRules,
} from './prompts';
import { type RunsRepo, type RunRow } from './runs.repo';
import { firstLine, slugify, truncateMiddle } from './text';
import { PATCH_EXCLUDES, resolveSandboxPath } from './tools';

export const FIX_JOB = 'fix_run';

export interface FixJobPayload extends Record<string, unknown> {
  runId: string;
  phase: 'run' | 'publish';
  /** Status the run had before a message resumed it; restored when the message needed no work. */
  resumeFrom?: RunStatus;
}

export interface FixDeps {
  config: AppConfig;
  clock: Clock;
  logger: Logger;
  settings: SettingsService;
  github: GithubPort & RepoAccess;
  llm: LlmService;
  runtime: SandboxRuntime;
  git: GitClient;
  notifications: NotificationEmitter;
  queue: JobQueue;
  findings: FindingsService;
  resources: ResourcesService;
  runs: RunsRepo;
  /** Records which findings a run could not fix. */
  assessments: Pick<AssessmentsRepo, 'upsertMany'>;
  /** Latest pre-analysis of an application; its summary goes into the task. */
  analyses: Pick<AnalysisRepo, 'latestRow'>;
  dataDir: string;
  /** Skill catalog for the agents; without it runs work without skills. */
  skills?: Pick<SkillsService, 'forRun'>;
  /** Tells how an application is deployed; without it runs work from the repository alone. */
  deployment?: DeploymentContextProvider;
  /** Builds and runs images for testing; without it runs cannot test containers. */
  dockerTest?: DockerTestRunner;
}

const EXTRA_AWAITING_TTL_MS = 24 * 60 * 60 * 1000;
const FINAL_STATUSES: readonly RunStatus[] = ['completed', 'merged', 'closed', 'cancelled'];
/** A message wakes a run in one of these states; `waiting` means the coordinator asked the operator. */
const RESUMABLE_STATUSES: readonly RunStatus[] = [
  'completed',
  'awaiting_approval',
  'failed',
  'waiting',
];
const MAX_PATCH_BYTES = 5 * 1024 * 1024;
const SANDBOX_FILE_LIMIT = 512 * 1024;
const MAX_CONTEXT_CHARS = 400_000;

export { latestReadiness };

export class FixService {
  constructor(private readonly deps: FixDeps) {}

  async list(limit = 100): Promise<Run[]> {
    return this.deps.runs.list(limit);
  }

  async get(id: string): Promise<Run> {
    return this.deps.runs.getDto(id);
  }

  async events(id: string, afterId: number, limit = 500): Promise<RunEventRecord[]> {
    await this.deps.runs.get(id);
    return this.deps.runs.eventsAfter(id, afterId, limit);
  }

  async start(input: CreateRunInput, trigger: 'manual' | 'auto'): Promise<Run> {
    const { runs, findings, resources, github, settings, llm } = this.deps;
    const selected = await findings.getMany(input.findingIds);
    if (selected.length === 0 || selected.length !== new Set(input.findingIds).size)
      throw badRequest('Some findings do not exist');
    const resourceIds = new Set(selected.map((finding) => finding.resourceId));
    if (resourceIds.size !== 1)
      throw badRequest('A run can only fix findings of a single application');
    if (selected.some((finding) => finding.status !== 'open'))
      throw badRequest('Only open findings can be fixed');
    // Findings an analysis or an earlier run found unfixable are not tried again until they change.
    const fixableNow = selected.filter((finding) => finding.fixability.state !== 'blocked');
    if (fixableNow.length === 0) {
      throw conflict(
        `These findings cannot be fixed now: ${selected[0]?.fixability.reason ?? 'marked as not fixable'}`,
      );
    }

    const resource = await resources.get(selected[0]?.resourceId as string);
    const fixability = assessFixability(
      resource,
      await github.accessibleRepos(),
      await github.blockedAccounts(),
    );
    if (!fixability.fixable || !resource.repoFullName)
      throw conflict(fixability.reason ?? 'This application cannot be fixed');
    if (await runs.activeRunForResource(resource.id))
      throw conflict('A fix run for this application is already in progress');
    await llm.resolve();

    const baseBranch =
      resource.gitBranch ?? (await github.repoInfo(resource.repoFullName)).defaultBranch;
    const fixSettings = await settings.getFix();
    const row = await runs.create(
      {
        resourceId: resource.id,
        status: 'queued',
        trigger,
        instructions: input.instructions ?? null,
        repoFullName: resource.repoFullName,
        baseBranch,
        workBranch: `${fixSettings.branchPrefix}/${slugify(resource.name)}-${crypto.randomUUID().slice(0, 8)}`,
      },
      fixableNow.map((finding) => finding.id),
    );
    await runs.appendEvent(row.id, {
      type: 'status',
      status: 'queued',
      message: `Queued (${trigger})`,
    });
    await this.enqueue(row.id, 'run');
    return runs.getDto(row.id);
  }

  /** One run per application: findings are grouped, the most severe go first when a group exceeds the cap. */
  async startMany(input: BulkRunInput): Promise<BulkRunResult> {
    const selected = await this.deps.findings.getMany(input.findingIds);
    if (selected.length === 0 || selected.length !== new Set(input.findingIds).size)
      throw badRequest('Some findings do not exist');

    const groups = new Map<string, Finding[]>();
    const unfixable = new Map<string, Finding[]>();
    for (const finding of selected) {
      if (finding.status !== 'open') continue;
      const target = finding.fixability.state === 'blocked' ? unfixable : groups;
      target.set(finding.resourceId, [...(target.get(finding.resourceId) ?? []), finding]);
    }

    const result: BulkRunResult = { runs: [], skipped: [], deferred: 0 };
    for (const [resourceId, group] of unfixable) {
      if (groups.has(resourceId)) continue;
      result.skipped.push({
        resourceId,
        resourceName: group[0]?.resourceName ?? 'Unknown application',
        findingCount: group.length,
        reason: `Cannot be fixed now: ${group[0]?.fixability.reason ?? 'marked as not fixable'}`,
      });
    }
    for (const [resourceId, group] of groups) {
      const ranked = [...group].sort(
        (a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity),
      );
      const batch = ranked.slice(0, MAX_FINDINGS_PER_RUN);
      try {
        result.runs.push(
          await this.start(
            {
              findingIds: batch.map((finding) => finding.id),
              ...(input.instructions ? { instructions: input.instructions } : {}),
            },
            'manual',
          ),
        );
        result.deferred += ranked.length - batch.length;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        result.skipped.push({
          resourceId,
          resourceName: group[0]?.resourceName ?? 'Unknown application',
          findingCount: group.length,
          reason: error.message,
        });
      }
    }
    return result;
  }

  async postMessage(id: string, text: string, author: string): Promise<void> {
    const run = await this.deps.runs.get(id);
    if (run.status === 'cancelled') throw conflict('This run was cancelled');
    if (run.status === 'merged' || run.status === 'closed')
      throw conflict(
        'The pull request of this run is closed. Start a new fix run from the findings.',
      );
    const resumable = RESUMABLE_STATUSES.includes(run.status as RunStatus);
    if (resumable && run.sandboxState !== 'active') {
      throw conflict(
        'The sandbox of this run no longer exists. Start a new fix run from the findings.',
      );
    }
    await this.deps.runs.appendEvent(id, { type: 'user', text, author });
    if (!resumable) return;
    await this.deps.runs.update(id, {
      status: 'queued',
      error: null,
      finishedAt: null,
      cancelRequested: false,
      sandboxExpiresAt: null,
    });
    await this.deps.runs.appendEvent(id, {
      type: 'status',
      status: 'queued',
      message: 'Resumed by message',
    });
    await this.enqueue(id, 'run', run.status as RunStatus);
  }

  async cancel(id: string): Promise<Run> {
    const run = await this.deps.runs.get(id);
    if (FINAL_STATUSES.includes(run.status as RunStatus)) return this.deps.runs.getDto(id);
    if (run.status === 'queued' || RESUMABLE_STATUSES.includes(run.status as RunStatus)) {
      await this.finishCancelled(run);
    } else {
      await this.deps.runs.update(id, { cancelRequested: true });
      await this.deps.runs.appendEvent(id, { type: 'note', text: 'Cancellation requested' });
    }
    return this.deps.runs.getDto(id);
  }

  async approve(id: string): Promise<Run> {
    const run = await this.deps.runs.get(id);
    if (run.status !== 'awaiting_approval') throw conflict('This run is not waiting for approval');
    await this.setStatus(run, 'finalizing', 'Approved, creating pull request');
    await this.enqueue(id, 'publish');
    return this.deps.runs.getDto(id);
  }

  async destroySandbox(id: string): Promise<Run> {
    const run = await this.deps.runs.get(id);
    if (isRunActive(run.status as RunStatus))
      throw conflict('Cancel the run before removing its sandbox');
    await this.destroy(run);
    return this.deps.runs.getDto(id);
  }

  async diff(id: string): Promise<RunDiff> {
    const run = await this.requireSandbox(id);
    const patch = await this.collectPatch(run, false);
    const stat = await this.deps.runtime.exec(
      run.sandboxName as string,
      [
        'bash',
        '-lc',
        `git add -A && git diff --cached --numstat ${run.baseSha ?? 'HEAD'} -- . ${PATCH_EXCLUDES.map((entry) => `'${entry}'`).join(' ')}`,
      ],
      { cwd: WORKSPACE, timeoutMs: 60_000 },
    );
    const files = stat.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [added, deleted, ...rest] = line.split('\t');
        return {
          path: rest.join('\t'),
          additions: Number(added) || 0,
          deletions: Number(deleted) || 0,
        };
      });
    return { patch, files };
  }

  async listFiles(id: string, directory: string): Promise<SandboxEntry[]> {
    const run = await this.requireSandbox(id);
    const target = resolveSandboxPath(directory || WORKSPACE);
    const result = await this.deps.runtime.exec(
      run.sandboxName as string,
      [
        'bash',
        '-c',
        'cd "$1" && find . -mindepth 1 -maxdepth 1 -not -name .git -printf "%y\\t%s\\t%f\\n"',
        'ls',
        target,
      ],
      { cwd: WORKSPACE, timeoutMs: 30_000 },
    );
    if (result.exitCode !== 0) throw badRequest(result.stderr.trim() || 'Directory not found');
    return result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [kind, size, ...name] = line.split('\t');
        return {
          name: name.join('\t'),
          type: kind === 'd' ? ('dir' as const) : ('file' as const),
          size: Number(size) || 0,
        };
      })
      .sort((a, b) =>
        a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1,
      );
  }

  async readFile(
    id: string,
    filePath: string,
  ): Promise<{ content: string; truncated: boolean; binary: boolean }> {
    const run = await this.requireSandbox(id);
    const buffer = await this.deps.runtime.readFile(
      run.sandboxName as string,
      resolveSandboxPath(filePath),
      SANDBOX_FILE_LIMIT + 1,
    );
    if (!buffer) throw badRequest('File not found');
    if (buffer.includes(0)) return { content: '', truncated: false, binary: true };
    const truncated = buffer.length > SANDBOX_FILE_LIMIT;
    return {
      content: buffer.subarray(0, SANDBOX_FILE_LIMIT).toString('utf8'),
      truncated,
      binary: false,
    };
  }

  async execute(payload: FixJobPayload): Promise<void> {
    const run = await this.deps.runs.get(payload.runId);
    if (run.status === 'cancelled') return;
    try {
      if (payload.phase === 'publish') {
        if (run.status !== 'finalizing') return;
        await this.publish(run);
        return;
      }
      if (!['queued', 'provisioning', 'running', 'finalizing'].includes(run.status)) return;
      await this.runAgentPhase(run, payload.resumeFrom);
    } catch (error) {
      this.deps.logger.error({ err: error, runId: run.id }, 'fix run failed');
      await this.fail(run.id, errorMessage(error));
    }
  }

  /** Moves runs on once GitHub reports their pull request as merged or closed. */
  async syncPullRequests(): Promise<number> {
    let changed = 0;
    for (const run of await this.deps.runs.withOpenPullRequest(100)) {
      if (run.prNumber === null) continue;
      try {
        const state = await this.deps.github.pullRequestState(run.repoFullName, run.prNumber);
        if (state === 'open') continue;
        const status: RunStatus = state === 'merged' ? 'merged' : 'closed';
        await this.deps.runs.update(run.id, { status });
        await this.deps.runs.appendEvent(run.id, {
          type: 'status',
          status,
          message: status === 'merged' ? 'Pull request merged' : 'Pull request closed',
        });
        changed += 1;
      } catch (error) {
        this.deps.logger.warn({ err: error, runId: run.id }, 'pull request sync failed');
      }
    }
    return changed;
  }

  async expireSandboxes(): Promise<number> {
    const expired = await this.deps.runs.expiredSandboxes(this.deps.clock());
    for (const run of expired)
      await this.destroy(run).catch((error: unknown) =>
        this.deps.logger.warn({ err: error }, 'sandbox cleanup failed'),
      );
    return expired.length;
  }

  async reconcileOrphans(): Promise<number> {
    if (!(await this.deps.runtime.ping())) return 0;
    const names = await this.deps.runtime.listByLabel('openfix.managed=true');
    const known = new Set(
      (await this.deps.runs.runsWithActiveSandbox()).map((run) => run.sandboxName),
    );
    let removed = 0;
    for (const name of names) {
      if (known.has(name)) continue;
      await this.deps.runtime.remove(name);
      removed += 1;
    }
    if (this.deps.dockerTest) {
      const active = new Set((await this.deps.runs.runsWithActiveSandbox()).map((run) => run.id));
      try {
        removed += await this.deps.dockerTest.reconcile(active);
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'could not reconcile Docker test resources');
      }
    }
    return removed;
  }

  private async runAgentPhase(initial: RunRow, resumeFrom?: RunStatus): Promise<void> {
    const { runs, settings, llm } = this.deps;
    const fixSettings = await settings.getFix();
    const { client, config: llmConfig } = await llm.resolve();
    let run = initial;

    if (run.sandboxState !== 'active') {
      await this.setStatus(run, 'provisioning', 'Preparing sandbox');
      await this.emitNotification('fix.started', run);
      run = await this.provision(run, fixSettings);
    }
    run = await runs.update(run.id, {
      status: 'running',
      startedAt: run.startedAt ?? this.deps.clock(),
      error: null,
    });
    await runs.appendEvent(run.id, { type: 'status', status: 'running' });

    const findingIds = await runs.findingIdsOf(run.id);
    const findings = await this.deps.findings.getMany(findingIds);
    const resource = await this.deps.resources.get(run.resourceId);
    const baseSha = run.baseSha ?? 'HEAD';

    let { events, lastId } = await runs.allEvents(run.id);
    if (!events.some((event) => event.type === 'user' && event.author === OPENFIX_AUTHOR)) {
      const sourceName = findings[0]?.sourceName ?? 'unknown';
      const hasDeploymentContext = await this.writeDeploymentContext(run, resource);
      const analysis = await this.deps.analyses.latestRow(resource.id);
      const hardened = await settings.getHardenedImagesRuntime();
      const imageCheck = hardened.enabled
        ? readImageCheck(resource.metadata, hardened.registry)
        : null;
      const prompt = buildTaskPrompt({
        resourceName: resource.name,
        resourceKind: resource.kind,
        sourceName,
        repoFullName: run.repoFullName,
        baseBranch: run.baseBranch,
        baseSha,
        findings,
        instructions: run.instructions,
        hasDeploymentContext,
        analysisSummary: analysis?.status === 'completed' ? analysis.summary : null,
        hardenedImages: hardened.enabled
          ? {
              registry: hardened.registry,
              status: imageCheck?.status ?? null,
              images: imageCheck?.images.map((image) => image.ref) ?? [],
              dockerTesting: fixSettings.dockerTesting && this.deps.dockerTest !== undefined,
            }
          : null,
      });
      const event: RunEvent = { type: 'user', text: prompt, author: OPENFIX_AUTHOR };
      lastId = await runs.appendEvent(run.id, event);
      events = [...events, event];
    }

    // An operator is around when the run was started by hand or somebody already wrote to it.
    const interactive =
      run.trigger === 'manual' ||
      events.some((event) => event.type === 'user' && !PLATFORM_AUTHORS.includes(event.author));
    let cursor = lastId;
    const rules = platformRules({
      repoFullName: run.repoFullName,
      baseBranch: run.baseBranch,
      baseSha,
      commandTimeoutSeconds: fixSettings.commandTimeoutSeconds,
    });
    const systemPrompt = await settings.getSystemPrompt();
    const dockerRunner = fixSettings.dockerTesting ? this.deps.dockerTest : undefined;
    const hardenedRuntime = await settings.getHardenedImagesRuntime();
    const registryAuth =
      hardenedRuntime.enabled && hardenedRuntime.auth
        ? { registry: hardenedRuntime.registry, ...hardenedRuntime.auth }
        : undefined;
    const skills = await this.deps.skills?.forRun({ docker: dockerRunner !== undefined });
    const skillSummaries = skills ? await skills.catalog() : [];
    const catalog = skills ? describeCatalog(skillSummaries) : '';
    const skillBlock = catalog ? `\n\n${catalog}` : '';
    const coordinatorSystem = `${systemPrompt}\n\n${rules}\n\n${coordinatorRules({ interactive })}${skillBlock}`;
    const workerSystem = `${systemPrompt}\n\n${rules}\n\n${workerRules()}${skillBlock}`;
    if (await settings.developerMode()) {
      await this.recordTrace(
        run.id,
        buildTrace({
          capturedAt: this.deps.clock(),
          llm: llmConfig,
          prompts: { coordinator: coordinatorSystem, worker: workerSystem },
          fix: fixSettings,
          skills: skillSummaries,
        }),
      );
    }

    const crew = await runCrew(
      {
        llm: client,
        runtime: this.deps.runtime,
        sandbox: run.sandboxName as string,
        baseSha,
        commandTimeoutSeconds: fixSettings.commandTimeoutSeconds,
        emit: async (event) => {
          await runs.appendEvent(run.id, event);
          if (event.type === 'usage')
            await runs.addUsage(run.id, event.inputTokens, event.outputTokens);
        },
        loadEvents: async () => (await runs.allEvents(run.id)).events,
        skills,
        docker: dockerRunner
          ? createDockerTesting({
              runId: run.id,
              sandbox: run.sandboxName as string,
              runtime: this.deps.runtime,
              runner: dockerRunner,
              buildTimeoutSeconds: Math.max(120, fixSettings.commandTimeoutSeconds),
              registryAuth,
            })
          : undefined,
        pullOperatorMessages: async () => {
          const messages = await runs.humanMessagesAfter(run.id, cursor);
          for (const message of messages) cursor = Math.max(cursor, message.id);
          return messages.map((message) => message.text);
        },
        hasPendingOperatorMessage: async () =>
          (await runs.humanMessagesAfter(run.id, cursor)).length > 0,
        isCancelled: async () => (await runs.get(run.id)).cancelRequested,
      },
      {
        coordinatorSystem,
        workerSystem,
        coordinatorHistory: events,
        maxSteps: fixSettings.maxSteps,
        maxTokens: llmConfig.maxTokens,
        temperature: llmConfig.temperature,
        maxContextChars: MAX_CONTEXT_CHARS,
        interactive,
      },
    );
    await this.afterAgent(run.id, crew, fixSettings, resumeFrom);
  }

  /** Developer mode: keeps the prompts and settings this phase of the run was given. */
  private async recordTrace(runId: string, trace: DevTrace): Promise<void> {
    try {
      const row = await this.deps.runs.get(runId);
      const earlier = devTraceSchema.array().safeParse(row.metadata[DEV_TRACE_KEY]);
      const traces = [...(earlier.success ? earlier.data : []), trace].slice(-MAX_RUN_TRACES);
      await this.deps.runs.update(runId, {
        metadata: { ...row.metadata, [DEV_TRACE_KEY]: traces },
      });
    } catch (error) {
      this.deps.logger.warn({ runId, message: errorMessage(error) }, 'could not store run trace');
    }
  }

  /** Puts what the deployment platform knows about the application into the sandbox. */
  private async writeDeploymentContext(
    run: RunRow,
    resource: { sourceId: string; externalId: string },
  ): Promise<boolean> {
    const { deployment, runtime, runs } = this.deps;
    if (!deployment || !run.sandboxName) return false;
    try {
      const context = await deployment.describe(resource);
      if (!context) return false;
      const archive = await contextArchive({ 'deployment.md': renderDeploymentContext(context) });
      await runtime.putArchive(run.sandboxName, '/', archive);
      await runs.appendEvent(run.id, {
        type: 'note',
        text: 'Deployment context written to /openfix/context/deployment.md',
      });
      return true;
    } catch (error) {
      await runs.appendEvent(run.id, {
        type: 'note',
        text: `Deployment context unavailable: ${errorMessage(error)}`,
      });
      return false;
    }
  }

  private async afterAgent(
    runId: string,
    crew: CrewOutcome,
    fixSettings: FixSettings,
    resumeFrom?: RunStatus,
  ): Promise<void> {
    const { outcome } = crew;
    const run = await this.deps.runs.get(runId);
    switch (outcome.kind) {
      case 'cancelled':
        await this.finishCancelled(run);
        return;
      case 'max_steps':
        await this.fail(runId, 'Step limit reached. Send a message to let the agent continue.');
        return;
      case 'error':
        await this.fail(runId, outcome.message);
        return;
      case 'yielded':
        // Only the worker yields; the coordinator never does. Treat it like a reply to stay safe.
        await this.waitForOperator(run, outcome.lastText, crew.delegated, resumeFrom);
        return;
      case 'replied':
        await this.waitForOperator(run, outcome.text, crew.delegated, resumeFrom);
        return;
      case 'finished':
        break;
    }
    await this.deps.runs.update(runId, { summary: outcome.summary });
    if (outcome.unfixed && outcome.unfixed.length > 0) {
      await this.recordUnfixed(run, outcome.unfixed);
    }
    if (outcome.readiness && outcome.readiness.length > 0) {
      await this.deps.runs.appendEvent(runId, { type: 'readiness', items: outcome.readiness });
    }
    if (!outcome.success) {
      await this.fail(runId, outcome.summary);
      return;
    }
    await this.setStatus(run, 'finalizing', 'Collecting changes');
    if (fixSettings.createPr) {
      await this.publish(await this.deps.runs.get(runId));
      return;
    }
    const patch = await this.collectPatch(run, true);
    if (!patch.trim()) {
      await this.fail(runId, 'The agent reported success but made no changes.');
      return;
    }
    await this.finishStatus(
      runId,
      'awaiting_approval',
      'Ready for approval',
      EXTRA_AWAITING_TTL_MS,
    );
    await this.emitNotification('fix.awaiting_approval', await this.deps.runs.get(runId));
  }

  /** Findings the coordinator decided not to fix become "cannot be fixed now" with its reason. */
  private async recordUnfixed(run: RunRow, unfixed: UnfixedFinding[]): Promise<void> {
    const { runs, findings, assessments } = this.deps;
    const ranked = rankFindings(await findings.getMany(await runs.findingIdsOf(run.id)));
    const items: Array<Parameters<typeof assessments.upsertMany>[0][number]> = [];
    const lines: string[] = [];
    for (const entry of unfixed) {
      const finding = ranked[entry.finding - 1];
      // Only vulnerabilities can be parked: hiding a failed deployment would hide an outage.
      if (!finding || finding.kind !== 'vulnerability') continue;
      items.push({
        findingId: finding.id,
        resourceId: run.resourceId,
        verdict: 'blocked',
        reason: entry.reason,
        source: 'run',
      });
      lines.push(`- ${finding.title}: ${entry.reason}`);
    }
    if (items.length === 0) return;
    await assessments.upsertMany(items);
    await runs.appendEvent(run.id, {
      type: 'note',
      text: `Not fixed, marked as not fixable now:\n${lines.join('\n')}`,
    });
  }

  /**
   * The coordinator ended its turn with a plain message. A message that only asked something
   * returns the run to the state it had; anything else leaves it waiting for the operator.
   */
  private async waitForOperator(
    run: RunRow,
    text: string,
    delegated: boolean,
    resumeFrom?: RunStatus,
  ): Promise<void> {
    if (!delegated && (resumeFrom === 'completed' || resumeFrom === 'awaiting_approval')) {
      await this.finishStatus(
        run.id,
        resumeFrom,
        resumeFrom === 'completed' ? 'Answered' : 'Ready for approval',
        resumeFrom === 'awaiting_approval' ? EXTRA_AWAITING_TTL_MS : 0,
      );
      return;
    }
    await this.finishStatus(run.id, 'waiting', 'Waiting for your answer', EXTRA_AWAITING_TTL_MS);
    if (resumeFrom === undefined) {
      await this.emitNotification('fix.needs_input', await this.deps.runs.get(run.id), text);
    }
  }

  private async publish(run: RunRow): Promise<void> {
    const { git, github, deps } = { git: this.deps.git, github: this.deps.github, deps: this.deps };
    if (run.sandboxState !== 'active')
      throw new AppError('sandbox_missing', 'The sandbox no longer exists', 409);
    const patch = await this.collectPatch(run, true);
    if (!patch.trim()) {
      await this.fail(run.id, 'The agent reported success but made no changes.');
      return;
    }

    const { token } = await github.tokenForRepo(run.repoFullName);
    const dir = this.workspaceDir(run.id);
    let baseSha = run.baseSha ?? '';
    if (!(await this.exists(dir)) || !baseSha) {
      await mkdir(path.dirname(dir), { recursive: true });
      baseSha = (
        await git.clone({
          url: github.cloneUrl(run.repoFullName),
          token,
          branch: run.baseBranch,
          dir,
          depth: 50,
        })
      ).sha;
      await deps.runs.update(run.id, { baseSha });
    }
    await git.prepareBranch(dir, { branch: run.workBranch, baseSha });
    if (!(await git.applyPatch(dir, patch))) {
      await this.fail(run.id, 'The generated patch is empty.');
      return;
    }

    const allFindings = await this.deps.findings.getMany(await deps.runs.findingIdsOf(run.id));
    const notFixed = allFindings.filter(
      (finding) => finding.fixability.state === 'blocked' && finding.fixability.source === 'run',
    );
    const findings = allFindings.filter((finding) => !notFixed.includes(finding));
    const resource = await deps.resources.get(run.resourceId);
    const title =
      findings.length === 1 && findings[0]
        ? `fix: ${firstLine(findings[0].title, 100)}`
        : `fix: resolve ${findings.length} findings in ${resource.name}`;
    const summary = (await deps.runs.get(run.id)).summary ?? 'Automated fix.';
    const readiness = latestReadiness((await deps.runs.allEvents(run.id)).events);
    const commitSha = await git.commit(dir, {
      message: `${title}\n\n${summary}`,
      authorName: 'OpenFix',
      authorEmail: 'openfix@users.noreply.github.com',
    });
    if (!commitSha) {
      await this.fail(run.id, 'Nothing to commit after applying the patch.');
      return;
    }
    await git.push({ dir, url: github.cloneUrl(run.repoFullName), token, branch: run.workBranch });

    const pr = await github.openPullRequest(run.repoFullName, {
      title: `OpenFix: ${title.replace(/^fix: /, '')}`,
      body: buildPullRequestBody({
        summary,
        findings: findings.map((finding: Finding) => ({
          severity: finding.severity,
          title: finding.title,
        })),
        runUrl: `${deps.config.appOrigin}/runs/${run.id}`,
        readiness,
        notFixed: notFixed.map((finding) => ({
          title: finding.title,
          reason: finding.fixability.reason ?? 'Not fixable safely',
        })),
      }),
      head: run.workBranch,
      base: run.baseBranch,
    });
    if (!pr.created)
      await github.comment(run.repoFullName, pr.number, `OpenFix pushed an update.\n\n${summary}`);

    await deps.runs.update(run.id, { prUrl: pr.url, prNumber: pr.number });
    await deps.runs.appendEvent(run.id, {
      type: 'note',
      text: `Pull request ${pr.created ? 'created' : 'updated'}: ${pr.url}`,
    });
    await this.finishStatus(run.id, 'completed', 'Pull request ready');
    await this.emitNotification('fix.pr_created', await deps.runs.get(run.id));
  }

  private async provision(run: RunRow, fixSettings: FixSettings): Promise<RunRow> {
    const { github, git, runtime, config, runs } = this.deps;
    const { token } = await github.tokenForRepo(run.repoFullName);
    const dir = this.workspaceDir(run.id);
    await git.remove(dir);
    await mkdir(path.dirname(dir), { recursive: true });
    const { sha } = await git.clone({
      url: github.cloneUrl(run.repoFullName),
      token,
      branch: run.baseBranch,
      dir,
      depth: 50,
    });

    await runtime.ensureReady(config.env.SANDBOX_IMAGE, config.env.SANDBOX_NETWORK);
    const name = `openfix-${run.id.slice(0, 8)}`;
    await runtime.remove(name);
    await runtime.create({
      name,
      image: config.env.SANDBOX_IMAGE,
      network: config.env.SANDBOX_NETWORK,
      memoryMb: fixSettings.sandboxMemoryMb,
      cpus: fixSettings.sandboxCpus,
      labels: { 'openfix.managed': 'true', 'openfix.run': run.id },
    });
    await runtime.putArchive(name, WORKSPACE, tarDirectory(dir));
    await runs.appendEvent(run.id, {
      type: 'note',
      text: `Sandbox ${name} ready at ${run.baseBranch}@${sha.slice(0, 8)}`,
    });
    return runs.update(run.id, {
      sandboxName: name,
      sandboxState: 'active',
      sandboxExpiresAt: null,
      baseSha: sha,
    });
  }

  private async collectPatch(run: RunRow, enforceLimit: boolean): Promise<string> {
    const excludes = PATCH_EXCLUDES.map((entry) => `'${entry}'`).join(' ');
    const result = await this.deps.runtime.exec(
      run.sandboxName as string,
      [
        'bash',
        '-lc',
        `git -c core.fsmonitor=false add -A -- . ${excludes} && git -c core.fsmonitor=false diff --cached --binary --no-color --no-ext-diff ${run.baseSha ?? 'HEAD'} -- . ${excludes}`,
      ],
      { cwd: WORKSPACE, timeoutMs: 120_000, maxOutputBytes: MAX_PATCH_BYTES + 1024 },
    );
    if (result.exitCode !== 0)
      throw new Error(`Could not collect changes: ${result.stderr.trim().slice(0, 300)}`);
    if (enforceLimit && (result.truncated || result.stdoutBuffer.length > MAX_PATCH_BYTES)) {
      throw new Error('The change set is larger than 5 MiB. Reduce the scope of the fix.');
    }
    return result.stdout;
  }

  /** Test images and networks must not outlive the run; a failure here is logged, never fatal. */
  private async cleanupDockerTest(runId: string): Promise<void> {
    if (!this.deps.dockerTest) return;
    try {
      await this.deps.dockerTest.cleanup(runId);
    } catch (error) {
      this.deps.logger.warn({ runId, err: error }, 'could not remove Docker test resources');
    }
  }

  private async requireSandbox(id: string): Promise<RunRow> {
    const run = await this.deps.runs.get(id);
    if (run.sandboxState !== 'active' || !run.sandboxName)
      throw conflict('The sandbox is not available');
    return run;
  }

  private async destroy(run: RunRow): Promise<void> {
    if (run.sandboxName) await this.deps.runtime.remove(run.sandboxName);
    await this.cleanupDockerTest(run.id);
    await this.deps.git.remove(this.workspaceDir(run.id));
    await this.deps.runs.update(run.id, { sandboxState: 'destroyed', sandboxExpiresAt: null });
    await this.deps.runs.appendEvent(run.id, { type: 'note', text: 'Sandbox removed' });
    // Without its sandbox a run that waits for the operator can never continue and would block
    // the application for good.
    const current = await this.deps.runs.get(run.id);
    if (current.status === 'waiting' || current.status === 'awaiting_approval') {
      await this.deps.runs.update(run.id, { status: 'cancelled', finishedAt: this.deps.clock() });
      await this.deps.runs.appendEvent(run.id, {
        type: 'status',
        status: 'cancelled',
        message: 'The sandbox was removed',
      });
    }
  }

  private async finishCancelled(run: RunRow): Promise<void> {
    await this.deps.runs.update(run.id, {
      status: 'cancelled',
      finishedAt: this.deps.clock(),
      cancelRequested: false,
    });
    await this.deps.runs.appendEvent(run.id, {
      type: 'status',
      status: 'cancelled',
      message: 'Cancelled',
    });
    if (run.sandboxState === 'active') await this.destroy(await this.deps.runs.get(run.id));
  }

  private async fail(runId: string, message: string): Promise<void> {
    const run = await this.deps.runs.get(runId);
    if (run.status === 'cancelled') return;
    await this.deps.runs.appendEvent(runId, { type: 'error', message });
    await this.deps.runs.update(runId, { error: message });
    await this.finishStatus(runId, 'failed', message);
    await this.emitNotification('fix.failed', await this.deps.runs.get(runId), message);
  }

  private async finishStatus(
    runId: string,
    status: RunStatus,
    message: string,
    minTtlMs = 0,
  ): Promise<void> {
    const fixSettings = await this.deps.settings.getFix();
    const now = this.deps.clock();
    const ttl = Math.max(fixSettings.sandboxTtlMinutes * 60_000, minTtlMs);
    const run = await this.deps.runs.get(runId);
    await this.deps.runs.update(runId, {
      status,
      finishedAt: status === 'awaiting_approval' || status === 'waiting' ? null : now,
      sandboxExpiresAt: run.sandboxState === 'active' ? new Date(now.getTime() + ttl) : null,
    });
    await this.deps.runs.appendEvent(runId, { type: 'status', status, message });
  }

  private async setStatus(run: RunRow, status: RunStatus, message?: string): Promise<void> {
    await this.deps.runs.update(run.id, { status });
    await this.deps.runs.appendEvent(run.id, {
      type: 'status',
      status,
      ...(message ? { message } : {}),
    });
  }

  private async emitNotification(
    event:
      'fix.started' | 'fix.awaiting_approval' | 'fix.pr_created' | 'fix.failed' | 'fix.needs_input',
    run: RunRow,
    detail?: string,
  ): Promise<void> {
    const resource = await this.deps.resources.get(run.resourceId);
    const brief: RunBrief = {
      id: run.id,
      resourceName: resource.name,
      repoFullName: run.repoFullName,
      summary: run.summary,
      prUrl: run.prUrl,
    };
    if (event === 'fix.failed')
      await this.deps.notifications.emit({ event, run: brief, error: detail ?? 'Unknown error' });
    else if (event === 'fix.needs_input')
      await this.deps.notifications.emit({
        event,
        run: brief,
        question: truncateMiddle(detail ?? '', 600),
      });
    else await this.deps.notifications.emit({ event, run: brief });
  }

  private enqueue(
    runId: string,
    phase: 'run' | 'publish',
    resumeFrom?: RunStatus,
  ): Promise<boolean> {
    const payload: FixJobPayload = { runId, phase, ...(resumeFrom ? { resumeFrom } : {}) };
    return this.deps.queue.enqueue(FIX_JOB, payload, { dedupeKey: `fix:${runId}:${phase}` });
  }

  private workspaceDir(runId: string): string {
    return path.join(this.deps.dataDir, 'workspaces', runId);
  }

  private async exists(dir: string): Promise<boolean> {
    try {
      const { stat } = await import('node:fs/promises');
      return (await stat(dir)).isDirectory();
    } catch {
      return false;
    }
  }
}

/**
 * macOS bsdtar stores extended attributes (for example `com.apple.provenance`) as PAX records, and
 * the Docker daemon on Linux fails to apply them ("lsetxattr ... operation not supported").
 */
export function tarArguments(dir: string): string[] {
  return [
    '-C',
    dir,
    '--no-xattrs',
    '--owner=1000',
    '--group=1000',
    '--numeric-owner',
    '-cf',
    '-',
    '.',
  ];
}

export function tarDirectory(dir: string): Readable {
  const tar = spawn('tar', tarArguments(dir), {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  const out = new PassThrough();
  const stderr: Buffer[] = [];
  tar.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  tar.stdout.pipe(out, { end: false });
  tar.on('error', (error) => out.destroy(error));
  tar.on('close', (code) => {
    if (code === 0) out.end();
    else out.destroy(new Error(`tar failed (${code}): ${Buffer.concat(stderr).toString().trim()}`));
  });
  return out;
}
