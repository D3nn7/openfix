import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import { createSandboxTools, resolveSandboxPath, type ToolExecutor } from './tools';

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

describe('sandbox tools', () => {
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
    tools = createSandboxTools({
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

  it('signals completion through finish', async () => {
    const result = await call('finish', { success: true, summary: 'done' });
    expect(result.finish).toEqual({ success: true, summary: 'done' });
  });
});
