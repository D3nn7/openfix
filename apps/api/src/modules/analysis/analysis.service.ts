import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Analysis, Finding } from '@openfix/shared';
import type { AppConfig } from '../../config/env';
import type { Clock } from '../../platform/clock';
import { AppError, conflict, errorMessage } from '../../platform/errors';
import type { JobQueue } from '../../platform/jobs/queue';
import type { Logger } from '../../platform/logger';
import { assessFixability, type RepoAccess } from '../findings/resources.service';
import type { ResourcesService } from '../findings/resources.service';
import type { FindingsService } from '../findings/findings.service';
import type { AssessmentInput, AssessmentsRepo } from '../findings/assessments.repo';
import { runAgent } from '../fixes/agent-loop';
import type { GitClient } from '../fixes/git.client';
import { rankFindings } from '../fixes/prompts';
import { tarDirectory } from '../fixes/fix.service';
import type { GithubPort } from '../github/github.service';
import type { LlmService } from '../llm/llm.service';
import { WORKSPACE, type SandboxRuntime } from '../sandbox/sandbox.runtime';
import type { SettingsService } from '../settings/settings.service';
import { describeCatalog } from '../skills/skill';
import type { SkillsService } from '../skills/skills.service';
import { buildTrace, TranscriptRecorder } from '../developer/trace';
import { toAnalysis, type AnalysisRepo } from './analysis.repo';
import { createAnalysisTools, type AnalysisConclusion } from './analysis-tools';
import { hasImageBuildConfig, splitImageFindings } from './image-findings';
import { MAX_ANALYZED, analysisRules, buildAnalysisPrompt } from './prompts';

export const ANALYSIS_JOB = 'analysis_run';
export const ANALYSIS_LABEL = 'openfix.analysis';

export interface AnalysisJobPayload extends Record<string, unknown> {
  analysisId: string;
}

export interface AnalysisDeps {
  config: AppConfig;
  clock: Clock;
  logger: Logger;
  settings: SettingsService;
  github: GithubPort & RepoAccess;
  llm: LlmService;
  runtime: SandboxRuntime;
  git: GitClient;
  queue: JobQueue;
  findings: FindingsService;
  resources: ResourcesService;
  repo: AnalysisRepo;
  assessments: AssessmentsRepo;
  skills?: Pick<SkillsService, 'forRun'>;
  dataDir: string;
}

const HOUR_MS = 60 * 60 * 1000;
/** After a failed automatic analysis the same set of findings is not tried again for this long. */
const FAILURE_COOLDOWN_MS = 6 * HOUR_MS;
const DEADLINE_MS = 25 * 60 * 1000;
const STALE_MS = 2 * HOUR_MS;
const MAX_ANALYSIS_STEPS = 40;
/** Turns before the end at which the agent is told to wrap up. */
const WRAP_UP_STEPS = 5;

type SkipReason = string;

export class AnalysisService {
  constructor(private readonly deps: AnalysisDeps) {}

  /** Starts the analyses that are due: applications with open vulnerabilities nobody judged yet. */
  async evaluate(): Promise<number> {
    const open = await this.deps.findings.list({
      status: 'open',
      kind: 'vulnerability',
      limit: 500,
    });
    const resourceIds = new Set(
      open.filter((finding) => finding.fixability.state === 'unknown').map((f) => f.resourceId),
    );
    let started = 0;
    for (const resourceId of resourceIds) {
      try {
        const result = await this.prepare(resourceId, 'update');
        if (result.analysis) started += 1;
      } catch (error) {
        this.deps.logger.warn(
          { resourceId, message: errorMessage(error) },
          'could not start the pre-analysis',
        );
      }
    }
    return started;
  }

  /** Starts an analysis on request. Explains why when it cannot run. */
  async request(resourceId: string): Promise<Analysis> {
    const result = await this.prepare(resourceId, 'manual');
    if (!result.analysis) throw conflict(result.skipped ?? 'The analysis cannot start');
    return result.analysis;
  }

  async execute(payload: AnalysisJobPayload): Promise<void> {
    const { repo, logger } = this.deps;
    const row = await repo.get(payload.analysisId);
    if (row.status !== 'queued') return;
    await repo.update(row.id, { status: 'running' });
    const workspace = this.workspaceDir(row.id);
    const sandbox = `openfix-analysis-${row.id.slice(0, 8)}`;
    const recorder = (await this.deps.settings.developerMode()) ? new TranscriptRecorder() : null;
    try {
      const result = await this.analyse(row.id, row.resourceId, workspace, sandbox, recorder);
      await repo.finish(row.id, { status: 'completed', ...result });
    } catch (error) {
      logger.warn({ analysisId: row.id, message: errorMessage(error) }, 'pre-analysis failed');
      await repo.finish(row.id, {
        status: 'failed',
        error: error instanceof AppError ? error.message : errorMessage(error),
      });
    } finally {
      await this.storeTrace(row.id, recorder);
      await this.deps.runtime.remove(sandbox).catch(() => undefined);
      await this.deps.git.remove(workspace).catch(() => undefined);
    }
  }

  /** Removes sandboxes of analyses that are not running any more and ends stuck analyses. */
  async reconcile(): Promise<number> {
    const { runtime, repo, clock } = this.deps;
    const stale = await repo.failStale(new Date(clock().getTime() - STALE_MS));
    if (!(await runtime.ping())) return stale;
    let removed = 0;
    for (const name of await runtime.listByLabel(ANALYSIS_LABEL)) {
      const id = name.replace(/^openfix-analysis-/, '');
      if (await repo.isActiveByPrefix(id)) continue;
      await runtime.remove(name);
      removed += 1;
    }
    return removed + stale;
  }

  private async prepare(
    resourceId: string,
    trigger: 'update' | 'manual',
  ): Promise<{ analysis: Analysis | null; skipped: SkipReason | null }> {
    const { repo, resources, github, settings, queue, clock } = this.deps;
    const skip = (reason: SkipReason) => ({ analysis: null, skipped: reason });

    const resource = await resources.get(resourceId);
    if (resource.kind !== 'application') return skip('Only applications are analysed');
    if (!resource.analysisEnabled)
      return skip('The pre-analysis is switched off for this application');
    const fixability = assessFixability(
      resource,
      await github.accessibleRepos(),
      await github.blockedAccounts(),
    );
    if (!fixability.fixable) return skip(fixability.reason ?? 'The application cannot be fixed');
    if (!(await settings.getLlmRuntime())) return skip('The LLM is not configured');

    const candidates = await this.candidates(resourceId);
    if (candidates.length === 0) return skip('There are no open vulnerabilities to analyse');

    if (await repo.hasActive(resourceId)) return skip('An analysis is already running');
    const inputHash = hashOf(candidates);
    const last = await repo.latestRow(resourceId);
    if (trigger === 'update' && last && last.inputHash === inputHash) {
      const retryAfter = clock().getTime() - FAILURE_COOLDOWN_MS;
      if (last.status !== 'failed' || last.createdAt.getTime() > retryAfter)
        return skip('These findings were analysed already');
    }

    const row = await repo.create({
      resourceId,
      trigger,
      inputHash,
      findingCount: candidates.length,
    });
    await queue.enqueue(ANALYSIS_JOB, { analysisId: row.id } satisfies AnalysisJobPayload, {
      dedupeKey: `analysis:${row.id}`,
    });
    return { analysis: toAnalysis(row), skipped: null };
  }

  /** Open vulnerabilities with an upstream fix that nobody judged yet. */
  private async candidates(resourceId: string): Promise<Finding[]> {
    const open = await this.deps.findings.list({
      status: 'open',
      kind: 'vulnerability',
      resourceId,
      limit: 500,
    });
    return rankFindings(open.filter((finding) => finding.fixability.state === 'unknown'));
  }

  private async storeTrace(analysisId: string, recorder: TranscriptRecorder | null): Promise<void> {
    const trace = recorder?.snapshot();
    if (!trace) return;
    try {
      await this.deps.repo.update(analysisId, { trace });
    } catch (error) {
      this.deps.logger.warn({ analysisId, message: errorMessage(error) }, 'could not store trace');
    }
  }

  private async analyse(
    analysisId: string,
    resourceId: string,
    workspace: string,
    sandbox: string,
    recorder: TranscriptRecorder | null,
  ): Promise<{ summary: string; fixable: number; blocked: number }> {
    const { settings, llm, github, git, runtime, config, resources } = this.deps;
    const resource = await resources.get(resourceId);
    if (!resource.repoFullName) throw new Error('No GitHub repository linked');
    const fixSettings = await settings.getFix();
    const { client, config: llmConfig } = await llm.resolve();

    const candidates = await this.candidates(resourceId);
    if (candidates.length === 0)
      return { summary: 'There was nothing left to analyse.', fixable: 0, blocked: 0 };

    const baseBranch =
      resource.gitBranch ?? (await github.repoInfo(resource.repoFullName)).defaultBranch;
    const { token } = await github.tokenForRepo(resource.repoFullName);
    await mkdir(path.dirname(workspace), { recursive: true });
    await git.remove(workspace);
    await git.clone({
      url: github.cloneUrl(resource.repoFullName),
      token,
      branch: baseBranch,
      dir: workspace,
      depth: 1,
    });

    // Findings of the built image cannot be fixed without a Dockerfile: judge them here, so the
    // agent's steps go to the dependencies of the repository, and keep the verdicts even if the
    // agent fails later.
    const split = splitImageFindings(candidates, {
      hasImageBuildConfig: await hasImageBuildConfig(workspace),
    });
    const { image } = split;
    // The cap applies to what the agent has to research; the rest follows with the next analysis.
    const rest = split.rest.slice(0, MAX_ANALYZED);
    const imageVerdicts = await this.storeVerdicts(
      resourceId,
      analysisId,
      image.map(({ finding, reason }) => ({ finding, verdict: 'blocked' as const, reason })),
    );
    const imageNote = image.length
      ? `${image.length} ${image.length === 1 ? 'finding comes' : 'findings come'} from the built image and cannot be fixed in the repository, which has no Dockerfile or builder configuration.`
      : '';
    if (rest.length === 0) {
      return { summary: imageNote, fixable: 0, blocked: imageVerdicts.blocked };
    }

    await runtime.ensureReady(config.env.SANDBOX_IMAGE, config.env.SANDBOX_NETWORK);
    await runtime.remove(sandbox);
    await runtime.create({
      name: sandbox,
      image: config.env.SANDBOX_IMAGE,
      network: config.env.SANDBOX_NETWORK,
      memoryMb: fixSettings.sandboxMemoryMb,
      cpus: fixSettings.sandboxCpus,
      labels: { [ANALYSIS_LABEL]: analysisId },
    });
    await runtime.putArchive(sandbox, WORKSPACE, tarDirectory(workspace));

    const skills = await this.deps.skills?.forRun({ docker: false });
    const skillSummaries = skills ? await skills.catalog() : [];
    const catalog = skills ? describeCatalog(skillSummaries) : '';
    let conclusion: AnalysisConclusion | null = null;
    const deadline = this.deps.clock().getTime() + DEADLINE_MS;

    const maxSteps = Math.min(fixSettings.maxSteps, MAX_ANALYSIS_STEPS);
    const system = `${await settings.getSystemPrompt()}\n\n${analysisRules({
      repoFullName: resource.repoFullName,
      baseBranch,
      commandTimeoutSeconds: fixSettings.commandTimeoutSeconds,
      maxSteps,
    })}${catalog ? `\n\n${catalog}` : ''}`;
    const task = buildAnalysisPrompt({
      resourceName: resource.name,
      repoFullName: resource.repoFullName,
      baseBranch,
      findings: rest,
      judgedByPlatform: image.length,
    });
    if (recorder) {
      recorder.setTrace(
        buildTrace({
          capturedAt: this.deps.clock(),
          llm: llmConfig,
          prompts: { analysis: system },
          fix: { ...fixSettings, maxSteps },
          skills: skillSummaries,
        }),
      );
      recorder.push({ type: 'user', text: task, author: 'openfix' });
    }

    const outcome = await runAgent(
      {
        agent: 'coordinator',
        llm: client,
        tools: createAnalysisTools(
          {
            runtime,
            sandbox,
            commandTimeoutSeconds: fixSettings.commandTimeoutSeconds,
            skills,
          },
          (value) => {
            conclusion = value;
          },
        ),
        emit: async (event) => recorder?.push(event),
        pullUserMessages: async () => [],
        isCancelled: async () => this.deps.clock().getTime() > deadline,
      },
      {
        system,
        history: [{ role: 'user', text: task }],
        maxSteps,
        maxTokens: llmConfig.maxTokens,
        temperature: llmConfig.temperature,
        finishTool: 'conclude',
        wrapUpSteps: WRAP_UP_STEPS,
      },
    );

    if (outcome.kind === 'cancelled') throw new Error('The analysis took too long and was stopped');
    if (outcome.kind === 'max_steps') throw new Error('The analysis used up its step limit');
    if (outcome.kind === 'error') throw new Error(outcome.message);
    const result = conclusion as AnalysisConclusion | null;
    if (!result) throw new Error('The analysis ended without a result');

    const agentVerdicts = await this.storeVerdicts(
      resourceId,
      analysisId,
      result.verdicts.flatMap((verdict) => {
        const finding = rest[verdict.finding - 1];
        return finding
          ? [
              {
                finding,
                verdict: verdict.verdict,
                reason: verdict.reason,
                plan: verdict.plan ?? null,
              },
            ]
          : [];
      }),
    );
    return {
      summary: [imageNote, result.summary].filter(Boolean).join(' '),
      fixable: agentVerdicts.fixable,
      blocked: agentVerdicts.blocked + imageVerdicts.blocked,
    };
  }

  /** Stores verdicts for findings that are still open and unjudged; returns what was kept. */
  private async storeVerdicts(
    resourceId: string,
    analysisId: string,
    verdicts: Array<{
      finding: Finding;
      verdict: 'fixable' | 'blocked';
      reason: string;
      plan?: string | null;
    }>,
  ): Promise<{ fixable: number; blocked: number }> {
    const seen = new Set<string>();
    const assessments: AssessmentInput[] = [];
    for (const item of verdicts) {
      if (seen.has(item.finding.id)) continue;
      seen.add(item.finding.id);
      assessments.push({
        findingId: item.finding.id,
        resourceId,
        verdict: item.verdict,
        reason: item.reason,
        plan: item.plan ?? null,
        source: 'analysis',
        analysisId,
      });
    }
    // A finding that was fixed or changed while the analysis ran must not get a stale verdict.
    const stillOpen = new Set(
      (await this.deps.findings.getMany(assessments.map((item) => item.findingId)))
        .filter((finding) => finding.status === 'open' && finding.fixability.state === 'unknown')
        .map((finding) => finding.id),
    );
    const accepted = assessments.filter((item) => stillOpen.has(item.findingId));
    await this.deps.assessments.upsertMany(accepted);
    return {
      fixable: accepted.filter((item) => item.verdict === 'fixable').length,
      blocked: accepted.filter((item) => item.verdict === 'blocked').length,
    };
  }

  private workspaceDir(analysisId: string): string {
    return path.join(this.deps.dataDir, 'analysis', analysisId);
  }
}

function hashOf(findings: Finding[]): string {
  return createHash('sha256')
    .update(
      findings
        .map((finding) => finding.id)
        .sort()
        .join(','),
    )
    .digest('hex');
}
