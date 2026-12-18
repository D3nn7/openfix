import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { DEFAULT_FIX, analysisExportSchema } from '@openfix/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findings, resourceAnalyses, resources } from '../../platform/db/schema';
import { createTestApp, type TestApp } from '../../test/app';
import { FIXTURE_REPO, seedVulnerability } from '../../test/fixtures';
import { ingestSnapshot } from '../findings/ingest';
import { CliGitClient } from '../fixes/git.client';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import { LLM_CONFIG, ScriptedLlm, toolStep } from '../../test/scripted-llm';
import { ANALYSIS_JOB } from './analysis.service';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

const DETAILS = {
  package: 'lodash',
  packageType: 'npm',
  installedVersion: '4.17.0',
  fixedIn: '4.17.21',
  fixAvailable: true,
};

const conclude = (
  verdicts: Array<Record<string, unknown>>,
  summary = 'One fix is possible, the other is blocked by a parent package.',
) => toolStep('c1', 'conclude', { summary, findings: verdicts });

describe('pre-analysis', () => {
  let root: string;
  let remote: string;
  let ctx: TestApp;
  let runtime: LocalSandboxRuntime;
  let findingId: string;
  let resourceId: string;
  let llm: ScriptedLlm;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'openfix-analysis-'));
    remote = path.join(root, 'remote.git');
    const seed = path.join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'init', '-q', '-b', 'main', seed);
    await writeFile(path.join(seed, 'package.json'), '{"dependencies":{"lodash":"4.17.0"}}\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-q', '-m', 'initial');
    git(seed, 'push', '-q', remote, 'main');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const useLlm = (script: ConstructorParameters<typeof ScriptedLlm>[0]): void => {
    llm = new ScriptedLlm(script);
    vi.spyOn(ctx.container.llm, 'resolve').mockResolvedValue({ client: llm, config: LLM_CONFIG });
  };

  beforeEach(async () => {
    runtime = new LocalSandboxRuntime();
    ctx = await createTestApp({
      env: { DATA_DIR: path.join(root, `data-${crypto.randomUUID()}`) },
      deps: { runtime, dockerTest: null, git: new CliGitClient(['file:']) },
    });
    await ctx.login();
    const { container } = ctx;
    vi.spyOn(container.github, 'accessibleRepos').mockResolvedValue(new Set([FIXTURE_REPO]));
    vi.spyOn(container.github, 'tokenForRepo').mockResolvedValue({
      token: 'ghs_secret',
      installationId: 1,
    } as never);
    vi.spyOn(container.github, 'repoInfo').mockResolvedValue({ defaultBranch: 'main' });
    vi.spyOn(container.github, 'cloneUrl').mockReturnValue(`file://${remote}`);
    await container.settings.setLlm({ ...LLM_CONFIG, apiKey: 'sk-test' });
    ({ findingId, resourceId } = await seedVulnerability(ctx, FIXTURE_REPO, DETAILS));
    useLlm([
      toolStep('b1', 'bash', { command: 'cat package.json' }),
      conclude([
        {
          finding: 1,
          verdict: 'blocked',
          reason:
            'lodash is pinned to 4.17.0 by lodash-parent 3, whose peer range forbids 4.17.21.',
        },
      ]),
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await runtime.dispose();
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const runJobs = async (): Promise<void> => {
    for (let guard = 0; guard < 5; guard += 1) {
      const job = await ctx.container.queue.claim([ANALYSIS_JOB]);
      if (!job) return;
      await ctx.container.analysis.execute(job.payload as never);
      await ctx.container.queue.complete(job.id);
    }
  };

  const latest = async () => (await call('GET', '/api/resources')).json()[0].analysis;

  it('looks at the repository read-only and marks what cannot be fixed', async () => {
    const started = await call('POST', `/api/resources/${resourceId}/analysis`);
    expect(started.statusCode).toBe(202);
    expect(started.json()).toMatchObject({ status: 'queued', findingCount: 1, trigger: 'manual' });
    await runJobs();

    expect(await latest()).toMatchObject({
      status: 'completed',
      summary: 'One fix is possible, the other is blocked by a parent package.',
      fixable: 0,
      blocked: 1,
      error: null,
    });

    const [first] = llm.requests;
    const tools = first?.tools.map((tool) => tool.name);
    expect(tools).toEqual(['bash', 'read_file', 'list_files', 'read_skill', 'conclude']);
    expect(first?.system).toContain('Your role: analysis agent');
    expect(first?.system).toContain('- openfix-dependency-fixes:');
    const task = first?.messages[0];
    expect(task?.role === 'user' && task.text).toContain('package=lodash');
    expect(task?.role === 'user' && task.text).toContain('fixed_in=4.17.21');
    // The agent saw the repository, and the sandbox of the analysis is gone.
    const result = llm.requests[1]?.messages.at(-1);
    expect(result?.role === 'tool' && result.content).toContain('lodash');
    expect(runtime.created[0]?.labels['openfix.analysis']).toBeTruthy();
    expect(await runtime.state(runtime.created[0]?.name ?? '')).toBe('missing');
    expect(JSON.stringify(llm.requests)).not.toContain('ghs_secret');

    const finding = (await call('GET', `/api/findings/${findingId}`)).json();
    expect(finding).toMatchObject({
      awaitingFix: true,
      fixability: {
        state: 'blocked',
        source: 'analysis',
        reason: expect.stringContaining('peer range'),
      },
    });
    const dashboard = (await call('GET', '/api/dashboard')).json();
    expect(dashboard.openBySeverity.high).toBe(0);
    expect(dashboard.notFixable).toEqual({ noUpstreamFix: 0, blocked: 1 });
    expect((await call('GET', '/api/resources')).json()[0]).toMatchObject({
      openFindings: 0,
      awaitingFix: 1,
    });
  });

  it('keeps fixable verdicts as a plan for the fix run', async () => {
    useLlm([
      conclude(
        [
          {
            finding: 1,
            verdict: 'fixable',
            reason: 'Direct dependency',
            plan: 'Bump lodash to 4.17.21 in package.json',
          },
        ],
        'Everything can be fixed with one bump.',
      ),
    ]);
    await call('POST', `/api/resources/${resourceId}/analysis`);
    await runJobs();

    const finding = (await call('GET', `/api/findings/${findingId}`)).json();
    expect(finding.awaitingFix).toBe(false);
    expect(finding.fixability).toMatchObject({
      state: 'fixable',
      plan: 'Bump lodash to 4.17.21 in package.json',
    });
    expect(await latest()).toMatchObject({ fixable: 1, blocked: 0 });
  });

  it('starts by itself for new vulnerabilities, but not twice for the same ones', async () => {
    expect(await ctx.container.analysis.evaluate()).toBe(1);
    expect(await ctx.container.analysis.evaluate()).toBe(0); // already queued
    await runJobs();
    expect((await latest()).status).toBe('completed');
    expect(await ctx.container.analysis.evaluate()).toBe(0); // nothing unjudged is left
    expect(llm.requests).toHaveLength(2);
  });

  it('can be switched off per application', async () => {
    const off = await call('PATCH', `/api/resources/${resourceId}`, { analysisEnabled: false });
    expect(off.json().analysisEnabled).toBe(false);
    expect(await ctx.container.analysis.evaluate()).toBe(0);
    const manual = await call('POST', `/api/resources/${resourceId}/analysis`);
    expect(manual.statusCode).toBe(409);
    expect(manual.json().error.message).toContain('switched off');
    expect(await latest()).toBeNull();

    await call('PATCH', `/api/resources/${resourceId}`, { analysisEnabled: true });
    expect(await ctx.container.analysis.evaluate()).toBe(1);
  });

  it('does not run without LLM, without repository access or without anything to analyse', async () => {
    await ctx.container.settings.setLlm({ ...LLM_CONFIG, apiKey: 'sk-test' });
    vi.spyOn(ctx.container.settings, 'getLlmRuntime').mockResolvedValueOnce(null);
    expect(
      (await call('POST', `/api/resources/${resourceId}/analysis`)).json().error.message,
    ).toContain('LLM is not configured');

    vi.spyOn(ctx.container.github, 'accessibleRepos').mockResolvedValue(new Set());
    expect(
      (await call('POST', `/api/resources/${resourceId}/analysis`)).json().error.message,
    ).toContain('not installed');
    vi.spyOn(ctx.container.github, 'accessibleRepos').mockResolvedValue(new Set([FIXTURE_REPO]));

    await ctx.handle.db.update(findings).set({ status: 'ignored' });
    expect(
      (await call('POST', `/api/resources/${resourceId}/analysis`)).json().error.message,
    ).toContain('no open vulnerabilities');
  });

  it('leaves vulnerabilities without an upstream fix alone', async () => {
    await ctx.handle.db
      .update(findings)
      .set({ details: { ...DETAILS, fixAvailable: false } })
      .where(eq(findings.id, findingId));
    expect(await ctx.container.analysis.evaluate()).toBe(0);
    const finding = (await call('GET', `/api/findings/${findingId}`)).json();
    expect(finding.fixability.state).toBe('no_upstream_fix');
    expect(finding.awaitingFix).toBe(true);
  });

  it('marks the analysis as failed with the reason and retries only after a pause', async () => {
    useLlm([new Error('LLM exploded')]);
    await call('POST', `/api/resources/${resourceId}/analysis`);
    await runJobs();
    expect(await latest()).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('LLM exploded'),
    });
    expect(await runtime.state(runtime.created[0]?.name ?? '')).toBe('missing');
    expect(await ctx.container.analysis.evaluate()).toBe(0);

    await ctx.handle.db
      .update(resourceAnalyses)
      .set({ createdAt: new Date(Date.now() - 7 * 3600 * 1000) });
    expect(await ctx.container.analysis.evaluate()).toBe(1);
  });

  it('fails an analysis that ends without a result', async () => {
    useLlm([
      { text: 'I think it is fine.', stopReason: 'end' },
      { text: 'Really.', stopReason: 'end' },
      { text: 'Done.', stopReason: 'end' },
      { text: 'Yes.', stopReason: 'end' },
    ]);
    await call('POST', `/api/resources/${resourceId}/analysis`);
    await runJobs();
    expect(await latest()).toMatchObject({ status: 'failed' });
  });

  it('forgets a verdict when the finding changes, so the new facts get judged again', async () => {
    await call('POST', `/api/resources/${resourceId}/analysis`);
    await runJobs();
    expect((await call('GET', `/api/findings/${findingId}`)).json().fixability.state).toBe(
      'blocked',
    );

    const [row] = await ctx.handle.db.select().from(findings);
    const [resource] = await ctx.handle.db
      .select()
      .from(resources)
      .where(eq(resources.id, resourceId));
    await ingestSnapshot(ctx.handle.db, ctx.container.clock, row?.sourceId ?? '', {
      scope: 'security',
      resources: [{ externalId: resource?.externalId ?? '', kind: 'application', name: 'Shop' }],
      resourcesComplete: false,
      findings: [
        {
          resourceExternalId: resource?.externalId ?? '',
          kind: 'vulnerability',
          fingerprint: row?.fingerprint ?? '',
          severity: 'high',
          title: row?.title ?? '',
          summary: row?.summary ?? '',
          details: { ...DETAILS, fixedIn: '4.18.0' },
        },
      ],
      coverage: {},
      warnings: [],
    });
    const finding = (await call('GET', `/api/findings/${findingId}`)).json();
    expect(finding.fixability.state).toBe('unknown');
    expect(finding.awaitingFix).toBe(false);
  });

  it('lets the operator try a finding again', async () => {
    await call('POST', `/api/resources/${resourceId}/analysis`);
    await runJobs();
    const reset = await call('POST', `/api/findings/${findingId}/fixability/reset`);
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toMatchObject({
      awaitingFix: false,
      fixability: { state: 'unknown', reason: null },
    });
    expect(
      (await call('POST', `/api/findings/${crypto.randomUUID()}/fixability/reset`)).statusCode,
    ).toBe(404);
  });

  it('removes sandboxes of analyses that are gone and ends stuck analyses', async () => {
    await runtime.create({
      name: 'openfix-analysis-deadbeef',
      image: 'x',
      network: 'x',
      memoryMb: 1,
      cpus: 1,
      labels: { 'openfix.analysis': 'gone' },
    });
    const stuck = await ctx.container.analysisRepo.create({
      resourceId,
      trigger: 'update',
      inputHash: 'x',
      findingCount: 1,
    });
    await ctx.handle.db
      .update(resourceAnalyses)
      .set({ createdAt: new Date(Date.now() - 3 * 3600 * 1000) })
      .where(eq(resourceAnalyses.id, stuck.id));
    expect(await ctx.container.analysis.reconcile()).toBeGreaterThanOrEqual(2);
    expect(await runtime.state('openfix-analysis-deadbeef')).toBe('missing');
    expect((await ctx.container.analysisRepo.get(stuck.id)).status).toBe('failed');
  });
  describe('findings of the built image', () => {
    const IMAGE = {
      package: 'sudo',
      packageType: 'deb',
      installedVersion: '1.9.15',
      fixedIn: '1.9.16',
      fixAvailable: true,
    };

    const addFinding = async (fingerprint: string, details: Record<string, unknown>) => {
      const [row] = await ctx.handle.db.select().from(findings);
      const [resource] = await ctx.handle.db
        .select()
        .from(resources)
        .where(eq(resources.id, resourceId));
      await ingestSnapshot(ctx.handle.db, ctx.container.clock, row?.sourceId ?? '', {
        scope: 'security',
        resources: [{ externalId: resource?.externalId ?? '', kind: 'application', name: 'Shop' }],
        resourcesComplete: false,
        findings: [
          {
            resourceExternalId: resource?.externalId ?? '',
            kind: 'vulnerability',
            fingerprint,
            severity: 'critical',
            title: `CVE-2025-1 in ${String(details['package'])}`,
            summary: 'Fixed upstream',
            details,
          },
        ],
        coverage: {},
        warnings: [],
      });
      const rows = await ctx.handle.db.select().from(findings);
      return rows.find((item) => item.fingerprint === fingerprint)?.id ?? '';
    };

    it('judges them itself and shows the agent only the dependencies of the repository', async () => {
      const imageId = await addFinding('vulnerability:shop:CVE-2025-1:sudo', IMAGE);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      const analysis = await latest();
      expect(analysis).toMatchObject({
        status: 'completed',
        findingCount: 2,
        fixable: 0,
        blocked: 2,
      });
      expect(analysis.summary).toContain('1 finding comes from the built image');

      const image = (await call('GET', `/api/findings/${imageId}`)).json();
      expect(image.fixability).toMatchObject({
        state: 'blocked',
        source: 'analysis',
        reason: expect.stringContaining('deb package of the built image'),
      });

      const task = llm.requests[0]?.messages[0];
      const text = task?.role === 'user' ? task.text : '';
      expect(text).toContain('package=lodash');
      expect(text).not.toContain('package=sudo');
      expect(text).toContain('1 further finding comes from the built image');
    });

    it('needs no sandbox and no model when only image findings are left', async () => {
      await ctx.handle.db
        .update(findings)
        .set({ details: IMAGE })
        .where(eq(findings.id, findingId));
      useLlm([]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      expect(await latest()).toMatchObject({ status: 'completed', fixable: 0, blocked: 1 });
      expect(llm.requests).toHaveLength(0);
      expect(runtime.created).toHaveLength(0);
      expect((await call('GET', `/api/findings/${findingId}`)).json().fixability.state).toBe(
        'blocked',
      );
    });

    it('keeps those verdicts when the agent fails afterwards', async () => {
      const imageId = await addFinding('vulnerability:shop:CVE-2025-1:sudo', IMAGE);
      useLlm([new Error('LLM exploded')]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      expect(await latest()).toMatchObject({ status: 'failed' });
      expect((await call('GET', `/api/findings/${imageId}`)).json().fixability.state).toBe(
        'blocked',
      );
      // The lodash finding got no verdict and is looked at again next time.
      expect((await call('GET', `/api/findings/${findingId}`)).json().fixability.state).toBe(
        'unknown',
      );
    });

    it('leaves them to the agent when the repository builds its own image', async () => {
      const withDocker = path.join(root, `docker-${crypto.randomUUID()}`);
      git(root, 'clone', '-q', remote, withDocker);
      await writeFile(path.join(withDocker, 'Dockerfile'), 'FROM node:22\n');
      git(withDocker, 'add', '.');
      git(withDocker, 'commit', '-q', '-m', 'add Dockerfile');
      const dockerRemote = path.join(root, `docker-remote-${crypto.randomUUID()}.git`);
      git(root, 'init', '-q', '--bare', '-b', 'main', dockerRemote);
      git(withDocker, 'push', '-q', dockerRemote, 'main');
      vi.spyOn(ctx.container.github, 'cloneUrl').mockReturnValue(`file://${dockerRemote}`);

      const imageId = await addFinding('vulnerability:shop:CVE-2025-1:sudo', IMAGE);
      useLlm([
        conclude([
          // Ranked by severity: the critical image finding comes first.
          { finding: 1, verdict: 'fixable', reason: 'Base image', plan: 'Bump node:22 to 22.23' },
          { finding: 2, verdict: 'blocked', reason: 'Pinned by a parent package.' },
        ]),
      ]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      const task = llm.requests[0]?.messages[0];
      expect(task?.role === 'user' && task.text).toContain('package=sudo');
      expect((await call('GET', `/api/findings/${imageId}`)).json().fixability.state).toBe(
        'fixable',
      );
    });
  });

  describe('step budget', () => {
    it('asks the agent to wrap up and still gets a result from a long investigation', async () => {
      await ctx.container.settings.setFix({ ...DEFAULT_FIX, maxSteps: 6 });
      useLlm([
        toolStep('b1', 'bash', { command: 'ls' }),
        toolStep('b2', 'bash', { command: 'ls' }),
        toolStep('b3', 'bash', { command: 'ls' }),
        toolStep('b4', 'bash', { command: 'ls' }),
        toolStep('b5', 'bash', { command: 'ls' }),
        conclude([{ finding: 1, verdict: 'blocked', reason: 'Pinned by a parent package.' }]),
      ]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      expect(await latest()).toMatchObject({ status: 'completed', blocked: 1 });
      const system = llm.requests[0]?.system ?? '';
      expect(system).toContain('you have 6 turns in total');
      const last = llm.requests[5];
      expect(last?.tools.map((tool) => tool.name)).toEqual(['conclude']);
      const texts = (last?.messages ?? []).flatMap((message) =>
        message.role === 'user' ? [message.text] : [],
      );
      expect(texts.some((text) => text.includes('steps are left'))).toBe(true);
      expect(texts.some((text) => text.includes('last step'))).toBe(true);
    });
  });

  describe('developer mode', () => {
    const analysisId = async (): Promise<string> => {
      const [row] = await ctx.handle.db.select().from(resourceAnalyses);
      return row?.id ?? '';
    };
    const exportOf = (id: string, format = 'json') =>
      call('GET', `/api/analyses/${id}/export?format=${format}`);

    it('keeps nothing extra and exports nothing while it is off', async () => {
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();
      const [row] = await ctx.handle.db.select().from(resourceAnalyses);
      expect(row?.trace).toBeNull();
      expect((await exportOf(row?.id ?? '')).statusCode).toBe(403);
    });

    it('keeps the prompts and the transcript and exports them without credentials', async () => {
      await ctx.container.settings.setDeveloper({ enabled: true });
      useLlm([
        toolStep('b1', 'bash', {
          command: 'echo DB_PASSWORD=hunter2 ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        }),
        conclude([{ finding: 1, verdict: 'blocked', reason: 'Pinned by a parent package.' }]),
      ]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();

      const response = await exportOf(await analysisId());
      expect(response.statusCode).toBe(200);
      const bundle = analysisExportSchema.parse(response.json());
      expect(bundle.trace?.trace.model).toMatchObject({ model: 'test-model', provider: 'openai' });
      // The agent really gets 40 turns, whatever the general step setting says.
      expect(bundle.trace?.trace.limits.maxSteps).toBe(40);
      expect(bundle.trace?.trace.prompts['analysis']).toContain('Your role: analysis agent');
      expect(bundle.trace?.trace.skills.map((skill) => skill.name)).toContain(
        'openfix-dependency-fixes',
      );
      const types = bundle.trace?.events.map((event) => event.type) ?? [];
      expect(types).toEqual(expect.arrayContaining(['user', 'tool_call', 'tool_result', 'usage']));
      expect(bundle.trace?.events[0]).toMatchObject({ type: 'user', author: 'openfix' });
      expect(bundle.verdicts).toEqual([
        expect.objectContaining({ verdict: 'blocked', source: 'analysis' }),
      ]);
      expect(bundle.diagnostics.toolCalls.byName).toMatchObject({ bash: 1, conclude: 1 });
      expect(bundle.diagnostics.flags.map((flag) => flag.code)).not.toContain('no_transcript');

      const text = JSON.stringify(bundle);
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('ghp_abcdefghij');
      expect(text).not.toContain('ghs_secret');
      expect(text).toContain('DB_PASSWORD=[redacted]');
    });

    it('also keeps the transcript of an analysis that failed', async () => {
      await ctx.container.settings.setDeveloper({ enabled: true });
      useLlm([new Error('LLM exploded')]);
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();
      const bundle = analysisExportSchema.parse((await exportOf(await analysisId())).json());
      expect(bundle.analysis.status).toBe('failed');
      expect(bundle.trace?.events).toEqual([expect.objectContaining({ type: 'user' })]);
      expect(bundle.diagnostics.flags.map((flag) => flag.code)).toContain('failed');
    });

    it('says when developer mode was off while an analysis ran', async () => {
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();
      await ctx.container.settings.setDeveloper({ enabled: true });
      const bundle = analysisExportSchema.parse((await exportOf(await analysisId())).json());
      expect(bundle.trace).toBeNull();
      expect(bundle.diagnostics.flags.map((flag) => flag.code)).toContain('no_transcript');
    });

    it('renders a readable report', async () => {
      await ctx.container.settings.setDeveloper({ enabled: true });
      await call('POST', `/api/resources/${resourceId}/analysis`);
      await runJobs();
      const response = await exportOf(await analysisId(), 'md');
      expect(response.headers['content-type']).toContain('text/markdown');
      expect(response.headers['content-disposition']).toMatch(/\.md"$/);
      expect(response.body).toContain('# Pre-analysis');
      expect(response.body).toContain('## Diagnostics');
      expect(response.body).toContain('### System prompt');
      expect(response.body).toContain('## Transcript');
      expect(response.body).toContain('calls `bash`');
      expect(response.body).toContain('cat package.json');
    });
  });
});
