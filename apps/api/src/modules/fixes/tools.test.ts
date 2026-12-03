import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import {
  createCoordinatorTools,
  createWorkerTools,
  resolveSandboxPath,
  type ToolExecutor,
} from './tools';

describe('resolveSandboxPath', () => {
  it('resolves relative paths into the workspace', () => {
    expect(resolveSandboxPath('src/a.ts')).toBe('/workspace/src/a.ts');
    expect(resolveSandboxPath('/workspace')).toBe('/workspace');
    expect(resolveSandboxPath('/tmp/out.log')).toBe('/tmp/out.log');
  });

  it('rejects anything that escapes the workspace', () => {
    expect(() => resolveSandboxPath('../etc/passwd')).toThrow();
    expect(() => resolveSandboxPath('/etc/passwd')).toThrow();
    expect(() => resolveSandboxPath('/workspace/../etc')).toThrow();
    expect(() => resolveSandboxPath('/workspacefoo')).toThrow();
  });
});

describe('worker tools', () => {
  const runtime = new LocalSandboxRuntime();
  let tools: ToolExecutor;
  let counter = 0;

  const call = (name: string, input: Record<string, unknown>) =>
    tools.execute({ id: `t${(counter += 1)}`, name, input });

  beforeEach(async () => {
    await runtime.create({
      name: `tools-${counter}`,
      image: 'local',
      network: 'local',
      memoryMb: 128,
      cpus: 1,
      labels: {},
    });
    tools = createWorkerTools({
      runtime,
      sandbox: `tools-${counter}`,
      commandTimeoutSeconds: 5,
    });
  });

  afterEach(async () => {
    await runtime.remove(`tools-${counter}`);
    counter += 1;
  });

  it('writes, reads with line numbers and edits files', async () => {
    expect(
      (await call('write_file', { path: 'src/a.txt', content: 'one\ntwo\nthree' })).isError,
    ).toBe(false);
    const read = await call('read_file', { path: 'src/a.txt', start_line: 2, end_line: 3 });
    expect(read.output).toBe('     2\ttwo\n     3\tthree');

    const edit = await call('edit_file', { path: 'src/a.txt', old_string: 'two', new_string: '2' });
    expect(edit.isError).toBe(false);
    expect((await call('read_file', { path: 'src/a.txt' })).output).toContain('2\t2');
  });

  it('refuses ambiguous and missing edits', async () => {
    await call('write_file', { path: 'a.txt', content: 'x x' });
    const ambiguous = await call('edit_file', { path: 'a.txt', old_string: 'x', new_string: 'y' });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.output).toContain('2 places');

    const all = await call('edit_file', {
      path: 'a.txt',
      old_string: 'x',
      new_string: 'y',
      replace_all: true,
    });
    expect(all.isError).toBe(false);
    expect((await call('read_file', { path: 'a.txt' })).output).toContain('y y');

    const missing = await call('edit_file', { path: 'a.txt', old_string: 'zzz', new_string: '' });
    expect(missing.isError).toBe(true);
    expect((await call('read_file', { path: 'nope.txt' })).isError).toBe(true);
  });

  it('keeps new_string literal even with replacement patterns', async () => {
    await call('write_file', { path: 'a.txt', content: 'price' });
    await call('edit_file', { path: 'a.txt', old_string: 'price', new_string: "$& $1 $'" });
    expect((await call('read_file', { path: 'a.txt' })).output).toContain("$& $1 $'");
  });

  it('reports exit codes and output from bash', async () => {
    const ok = await call('bash', { command: 'echo hello' });
    expect(ok.isError).toBe(false);
    expect(ok.output).toContain('exit code: 0');
    expect(ok.output).toContain('hello');

    const failed = await call('bash', { command: 'echo boom >&2; exit 3' });
    expect(failed.isError).toBe(true);
    expect(failed.output).toContain('exit code: 3');
    expect(failed.output).toContain('boom');
  });

  it('enforces the command timeout', async () => {
    const result = await call('bash', { command: 'sleep 5', timeout_seconds: 1 });
    expect(result.isError).toBe(true);
    expect(result.output).toContain('timed out after 1s');
  });

  it('lists files without git and node_modules content', async () => {
    await call('write_file', { path: 'src/a.ts', content: '' });
    await call('write_file', { path: 'node_modules/pkg/index.js', content: '' });
    const listing = await call('list_files', { max_depth: 3 });
    expect(listing.output).toContain('src/a.ts');
    expect(listing.output).not.toContain('node_modules/pkg');
  });

  it('turns invalid input and unknown tools into error results', async () => {
    expect((await call('bash', {})).output).toContain('Invalid tool input');
    expect((await call('nope', {})).output).toContain('Unknown tool');
    expect((await call('read_file', { path: '/etc/passwd' })).isError).toBe(true);
    const broken = await tools.execute({
      id: 'x',
      name: 'bash',
      input: {},
      inputError: 'unexpected end of JSON',
    });
    expect(broken.output).toContain('unexpected end of JSON');
  });

  it('signals completion through report and has no finish tool', async () => {
    const result = await call('report', { success: true, summary: 'done' });
    expect(result.finish).toEqual({ success: true, summary: 'done' });
    expect((await call('finish', { success: true, summary: 'x' })).output).toContain(
      'Unknown tool',
    );
  });
});

describe('coordinator tools', () => {
  const runtime = new LocalSandboxRuntime();
  const sandbox = 'coordinator-box';
  const delegated: string[] = [];
  let tools: ToolExecutor;
  let baseSha = '';

  const call = (name: string, input: Record<string, unknown>) =>
    tools.execute({ id: name, name, input });
  const sh = (command: string) =>
    runtime.exec(sandbox, ['bash', '-lc', command], { cwd: '/workspace', timeoutMs: 10_000 });

  beforeEach(async () => {
    delegated.length = 0;
    await runtime.create({
      name: sandbox,
      image: 'local',
      network: 'local',
      memoryMb: 128,
      cpus: 1,
      labels: {},
    });
    await sh(
      'git init -q && git config user.email t@t && git config user.name t && echo one > a.txt && git add -A && git commit -qm base',
    );
    baseSha = (await sh('git rev-parse HEAD')).stdout.trim();
    tools = createCoordinatorTools({
      runtime,
      sandbox,
      baseSha,
      delegate: async (task) => {
        delegated.push(task);
        return { output: 'Worker report (success): done', isError: false };
      },
    });
  });

  afterEach(async () => {
    await runtime.remove(sandbox);
  });

  it('can read but never edit or run commands', () => {
    const names = tools.definitions().map((definition) => definition.name);
    expect(names).toEqual(
      expect.arrayContaining(['read_file', 'list_files', 'show_changes', 'delegate', 'finish']),
    );
    for (const forbidden of ['bash', 'write_file', 'edit_file', 'report'])
      expect(names).not.toContain(forbidden);
  });

  it('hands a trimmed task to the worker and returns its report', async () => {
    const result = await call('delegate', { task: '  rename the variable  ' });
    expect(delegated).toEqual(['rename the variable']);
    expect(result.output).toContain('Worker report');
    expect((await call('delegate', { task: '   ' })).output).toContain('Invalid tool input');
  });

  it('shows the changes against the base commit', async () => {
    expect((await call('show_changes', {})).output).toBe('No changes yet.');
    await sh('echo two >> a.txt && echo new > b.txt');
    const shown = (await call('show_changes', {})).output;
    expect(shown).toContain('a.txt');
    expect(shown).toContain('+two');
    expect(shown).toContain('b.txt');
  });

  it('signals completion through finish', async () => {
    const result = await call('finish', { success: false, summary: 'cannot fix safely' });
    expect(result.finish).toEqual({ success: false, summary: 'cannot fix safely' });
  });
});
