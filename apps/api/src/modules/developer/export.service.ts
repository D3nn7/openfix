import {
  EXPORT_VERSION,
  analysisTraceSchema,
  devTraceSchema,
  latestReadiness,
  type Analysis,
  type AnalysisExport,
  type DeveloperExport,
  type DeveloperExportQuery,
  type DiagnosticFlag,
  type ExportSummary,
  type Finding,
  type RunExport,
} from '@openfix/shared';
import { version } from '../../../package.json';
import type { Clock } from '../../platform/clock';
import { forbidden } from '../../platform/errors';
import { toAnalysis, type AnalysisRepo, type AnalysisRow } from '../analysis/analysis.repo';
import type { AssessmentsRepo } from '../findings/assessments.repo';
import type { FindingsService } from '../findings/findings.service';
import type { ResourcesService } from '../findings/resources.service';
import type { RunsRepo } from '../fixes/runs.repo';
import type { SettingsService } from '../settings/settings.service';
import { diagnose } from './diagnostics';
import { redactDeep } from './redact';
import { DEV_TRACE_KEY } from './trace';

export interface ExportDeps {
  clock: Clock;
  settings: Pick<SettingsService, 'developerMode'>;
  runs: RunsRepo;
  analyses: AnalysisRepo;
  assessments: AssessmentsRepo;
  findings: FindingsService;
  resources: ResourcesService;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const average = (values: number[]): number | null =>
  values.length === 0
    ? null
    : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;

const increment = (counts: Record<string, number>, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};

type VerdictRow = Awaited<ReturnType<AssessmentsRepo['forFindings']>>[number];

const toVerdict = (row: VerdictRow): RunExport['verdicts'][number] => ({
  findingId: row.findingId,
  verdict: row.verdict === 'fixable' ? 'fixable' : 'blocked',
  reason: row.reason,
  plan: row.plan,
  source: row.source === 'run' ? 'run' : 'analysis',
});

const pickFinding = (finding: Finding): RunExport['findings'][number] => ({
  id: finding.id,
  kind: finding.kind,
  severity: finding.severity,
  status: finding.status,
  title: finding.title,
  summary: finding.summary,
  details: finding.details,
  fixability: finding.fixability,
});

/**
 * Builds the files developers use to see how the agents behaved: transcripts, prompts, results and
 * numbers computed from them. Only available while developer mode is on, and everything that
 * leaves goes through the redaction pass first.
 */
export class ExportService {
  constructor(private readonly deps: ExportDeps) {}

  async assertEnabled(): Promise<void> {
    if (!(await this.deps.settings.developerMode())) {
      throw forbidden('Developer mode is off. Turn it on under Settings → Developer.');
    }
  }

  async exportRun(id: string, options: { events?: boolean } = {}): Promise<RunExport> {
    await this.assertEnabled();
    return this.buildRun(id, options.events ?? true);
  }

  async exportAnalysis(id: string, options: { events?: boolean } = {}): Promise<AnalysisExport> {
    await this.assertEnabled();
    return this.buildAnalysis(await this.deps.analyses.get(id), options.events ?? true);
  }

  async exportAll(query: DeveloperExportQuery): Promise<DeveloperExport> {
    await this.assertEnabled();
    const { days, limit, events: withEvents } = query;
    const since = new Date(this.deps.clock().getTime() - days * DAY_MS);

    const runs: RunExport[] = [];
    for (const run of await this.deps.runs.listSince(since, limit)) {
      runs.push(await this.buildRun(run.id, withEvents));
    }
    const analyses: AnalysisExport[] = [];
    for (const row of await this.deps.analyses.recentRows(since, limit)) {
      analyses.push(await this.buildAnalysis(row, withEvents));
    }
    return {
      kind: 'openfix.export',
      ...this.header(),
      range: { days, limit, events: withEvents },
      summary: summarize(runs, analyses),
      runs,
      analyses,
    };
  }

  private header(): {
    version: typeof EXPORT_VERSION;
    generatedAt: string;
    openfixVersion: string;
    redacted: true;
  } {
    return {
      version: EXPORT_VERSION,
      generatedAt: this.deps.clock().toISOString(),
      openfixVersion: version,
      redacted: true,
    };
  }

  private async buildRun(id: string, withEvents: boolean): Promise<RunExport> {
    const { runs, analyses, assessments, findings, resources } = this.deps;
    const [row, dto, records] = await Promise.all([
      runs.get(id),
      runs.getDto(id),
      runs.allEventRecords(id),
    ]);
    const resource = await resources.get(row.resourceId);
    const runFindings = await findings.getMany(dto.findingIds);
    const verdictRows = await assessments.forFindings(dto.findingIds);
    const verdicts = verdictRows.map(toVerdict);
    const analysisRow = await analyses.latestCompletedBefore(row.resourceId, row.createdAt);
    const analysis: Analysis | null = analysisRow ? toAnalysis(analysisRow) : null;
    const traces = devTraceSchema.array().safeParse(row.metadata[DEV_TRACE_KEY]);

    const extraFlags: DiagnosticFlag[] = [];
    const failedFixes = verdicts.filter(
      (verdict) => verdict.source === 'run' && verdict.verdict === 'blocked',
    );
    if (failedFixes.length > 0) {
      extraFlags.push({
        code: 'unfixed_findings',
        severity: 'info',
        message: `${failedFixes.length} of ${dto.findingIds.length} findings could not be fixed by the run`,
      });
      if (analysis && analysis.fixable > 0) {
        extraFlags.push({
          code: 'analysis_overoptimistic',
          severity: 'warn',
          message: `The pre-analysis expected ${analysis.fixable} fixable findings, the run could not fix ${failedFixes.length}`,
        });
      }
    }

    const events = records.map((record) => record.event);
    const bundle: RunExport = {
      kind: 'openfix.run',
      ...this.header(),
      run: dto,
      resource: {
        name: resource.name,
        kind: resource.kind,
        repoFullName: resource.repoFullName,
      },
      findings: runFindings.map(pickFinding),
      traces: withEvents && traces.success && traces.data.length > 0 ? traces.data : null,
      events: withEvents ? records : [],
      readiness: latestReadiness(events),
      analysis,
      verdicts,
      diagnostics: diagnose({
        kind: 'run',
        events,
        status: dto.status,
        error: dto.error,
        startedAt: dto.startedAt,
        finishedAt: dto.finishedAt,
        extraFlags,
      }),
    };
    return redactDeep(bundle);
  }

  private async buildAnalysis(row: AnalysisRow, withEvents: boolean): Promise<AnalysisExport> {
    const resource = await this.deps.resources.get(row.resourceId);
    const stored = analysisTraceSchema.safeParse(row.trace);
    const trace = stored.success ? stored.data : null;
    const verdicts = (await this.deps.assessments.forAnalysis(row.id)).map(toVerdict);
    const analysis = toAnalysis(row);
    const bundle: AnalysisExport = {
      kind: 'openfix.analysis',
      ...this.header(),
      analysis,
      resource: { name: resource.name, repoFullName: resource.repoFullName },
      verdicts,
      trace: withEvents ? trace : null,
      diagnostics: diagnose({
        kind: 'analysis',
        events: trace?.events ?? [],
        status: analysis.status,
        error: analysis.error,
        startedAt: analysis.createdAt,
        finishedAt: analysis.finishedAt,
        hasTranscript: trace !== null,
      }),
    };
    return redactDeep(bundle);
  }
}

export function summarize(runs: RunExport[], analyses: AnalysisExport[]): ExportSummary {
  const runStatus: Record<string, number> = {};
  const runFlags: Record<string, number> = {};
  for (const run of runs) {
    increment(runStatus, run.run.status);
    for (const flag of run.diagnostics.flags) increment(runFlags, flag.code);
  }
  const calls = runs.reduce((sum, run) => sum + run.diagnostics.toolCalls.total, 0);
  const errors = runs.reduce((sum, run) => sum + run.diagnostics.toolCalls.errors, 0);
  const steps = runs.map((run) =>
    Object.values(run.diagnostics.steps).reduce((sum, value) => sum + value, 0),
  );

  const analysisStatus: Record<string, number> = {};
  const analysisFlags: Record<string, number> = {};
  for (const analysis of analyses) {
    increment(analysisStatus, analysis.analysis.status);
    for (const flag of analysis.diagnostics.flags) increment(analysisFlags, flag.code);
  }

  return {
    runs: {
      total: runs.length,
      byStatus: runStatus,
      avgSteps: average(steps),
      avgDurationSeconds: average(
        runs.flatMap((run) =>
          run.diagnostics.durationSeconds === null ? [] : [run.diagnostics.durationSeconds],
        ),
      ),
      avgTokens: average(runs.map((run) => run.run.usage.inputTokens + run.run.usage.outputTokens)),
      toolErrorRate: calls === 0 ? null : Math.round((errors / calls) * 1000) / 1000,
      flags: runFlags,
    },
    analyses: {
      total: analyses.length,
      byStatus: analysisStatus,
      fixable: analyses.reduce((sum, analysis) => sum + analysis.analysis.fixable, 0),
      blocked: analyses.reduce((sum, analysis) => sum + analysis.analysis.blocked, 0),
      flags: analysisFlags,
    },
  };
}
