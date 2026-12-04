import { describe, expect, it } from 'vitest';
import { diffSkillFiles } from './skill-diff';

/** Applies the hunks of a single-file patch; proves the patch describes the change exactly. */
function apply(before: string, patch: string): string {
  const source = before === '' ? [] : before.replace(/\n$/, '').split('\n');
  const out: string[] = [];
  let cursor = 0;
  let current: string[] | null = null;
  const flush = (): void => {
    current = null;
  };
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@$/.exec(line);
    if (header) {
      flush();
      const start = Number(header[1]) - (header[2] === '0' ? -1 : 1);
      out.push(...source.slice(cursor, start));
      cursor = start;
      current = [];
      continue;
    }
    if (!current) continue;
    const marker = line.charAt(0);
    if (marker === ' ') {
      out.push(source[cursor] ?? '');
      cursor += 1;
    } else if (marker === '-') cursor += 1;
    else if (marker === '+') out.push(line.slice(1));
  }
  out.push(...source.slice(cursor));
  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

const lines = (count: number, prefix = 'line'): string =>
  `${Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join('\n')}\n`;

describe('diffSkillFiles', () => {
  it('is empty for identical skills', () => {
    expect(diffSkillFiles({ 'SKILL.md': 'a\n' }, { 'SKILL.md': 'a\n' })).toEqual({
      patch: '',
      files: [],
    });
  });

  it('describes added, removed and changed files in git format', () => {
    const result = diffSkillFiles(
      { 'SKILL.md': 'one\ntwo\nthree\n', 'old.md': 'gone\n' },
      { 'SKILL.md': 'one\n2\nthree\n', 'refs/new.md': 'fresh\n' },
    );
    expect(result.files).toEqual([
      { path: 'SKILL.md', status: 'modified', additions: 1, deletions: 1 },
      { path: 'old.md', status: 'removed', additions: 0, deletions: 1 },
      { path: 'refs/new.md', status: 'added', additions: 1, deletions: 0 },
    ]);
    expect(result.patch).toContain('diff --git a/SKILL.md b/SKILL.md');
    expect(result.patch).toContain('@@ -1,3 +1,3 @@\n one\n-two\n+2\n three');
    expect(result.patch).toContain('new file mode 100644\n--- /dev/null\n+++ b/refs/new.md');
    expect(result.patch).toContain('deleted file mode 100644\n--- a/old.md\n+++ /dev/null');
  });

  it('keeps distant changes in separate hunks with context', () => {
    const before = lines(40);
    const after = before.replace('line 2\n', 'two\n').replace('line 38\n', 'thirty-eight\n');
    const result = diffSkillFiles({ 'SKILL.md': before }, { 'SKILL.md': after });
    expect(result.patch.match(/^@@/gm)).toHaveLength(2);
    expect(apply(before, result.patch)).toBe(after);
  });

  it.each([
    ['inserts at the start', lines(8), `new\n${lines(8)}`],
    ['appends at the end', lines(8), `${lines(8)}tail\n`],
    ['removes everything', lines(5), ''],
    ['starts from nothing', '', lines(5)],
    ['rewrites', lines(30), lines(30, 'other')],
    ['moves a block', 'a\nb\nc\nd\ne\nf\ng\nh\n', 'e\nf\ng\nh\na\nb\nc\nd\n'],
  ])('produces an exact patch when it %s', (_name, before, after) => {
    const { patch } = diffSkillFiles({ 'SKILL.md': before }, { 'SKILL.md': after });
    expect(apply(before, patch)).toBe(after);
  });

  it('stays exact for pseudo-random edits', () => {
    let seed = 7;
    const next = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    for (let round = 0; round < 40; round += 1) {
      const before = Array.from({ length: 5 + next(40) }, () => `w${next(12)}`);
      const after = before.filter(() => next(4) !== 0);
      for (let i = 0; i < next(6); i += 1) after.splice(next(after.length + 1), 0, `x${next(9)}`);
      const a = `${before.join('\n')}\n`;
      const b = after.length > 0 ? `${after.join('\n')}\n` : '';
      const { patch } = diffSkillFiles({ 'SKILL.md': a }, { 'SKILL.md': b });
      expect(apply(a, patch)).toBe(b);
    }
  });

  it('falls back to replacing the file when the edit script would be huge', () => {
    const before = lines(1500);
    const after = lines(1500, 'other');
    const result = diffSkillFiles({ 'SKILL.md': before }, { 'SKILL.md': after });
    expect(result.files[0]).toMatchObject({ additions: 1500, deletions: 1500 });
    expect(apply(before, result.patch)).toBe(after);
  });
});
