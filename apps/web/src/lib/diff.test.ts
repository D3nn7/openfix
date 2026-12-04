import { describe, expect, it } from 'vitest';
import { parseDiff } from './diff';

const MODIFIED = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,3 +10,4 @@ export function a() {',
  ' keep',
  '-old',
  '+new',
  '+extra',
  ' tail',
  '',
].join('\n');

describe('parseDiff', () => {
  it('drops git header lines and numbers the remaining ones', () => {
    const [file] = parseDiff(MODIFIED);
    expect(file).toMatchObject({
      path: 'src/a.ts',
      oldPath: null,
      status: 'modified',
      additions: 2,
      deletions: 1,
    });
    const [hunk] = file?.hunks ?? [];
    expect(hunk?.context).toBe('export function a() {');
    expect(hunk?.lines.map((line) => [line.kind, line.oldNo, line.newNo, line.text])).toEqual([
      ['ctx', 10, 10, 'keep'],
      ['del', 11, null, 'old'],
      ['add', null, 11, 'new'],
      ['add', null, 12, 'extra'],
      ['ctx', 12, 13, 'tail'],
    ]);
  });

  it('treats dashes inside a hunk as changes, not as file markers', () => {
    const [file] = parseDiff(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- removed\n+++ added',
    );
    expect(file?.hunks[0]?.lines.map((line) => line.kind)).toEqual(['del', 'add']);
    expect(file).toMatchObject({ additions: 1, deletions: 1 });
  });

  it('splits several files and keeps hunks apart', () => {
    const second = [
      'diff --git a/b.txt b/b.txt',
      '--- a/b.txt',
      '+++ b/b.txt',
      '@@ -1 +1 @@',
      '-1',
      '+2',
    ];
    const files = parseDiff(`${MODIFIED}${second.join('\n')}\n`);
    expect(files.map((file) => file.path)).toEqual(['src/a.ts', 'b.txt']);
    expect(files[1]?.hunks).toHaveLength(1);
  });

  it('detects added, deleted and renamed files', () => {
    const files = parseDiff(
      [
        'diff --git a/new.txt b/new.txt',
        'new file mode 100644',
        'index 0000000..111',
        '--- /dev/null',
        '+++ b/new.txt',
        '@@ -0,0 +1 @@',
        '+hello',
        'diff --git a/gone.txt b/gone.txt',
        'deleted file mode 100644',
        'index 111..0000000',
        '--- a/gone.txt',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-bye',
        'diff --git a/old name.txt b/new name.txt',
        'similarity index 100%',
        'rename from old name.txt',
        'rename to new name.txt',
      ].join('\n'),
    );
    expect(files.map((file) => [file.path, file.status, file.oldPath])).toEqual([
      ['new.txt', 'added', null],
      ['gone.txt', 'deleted', null],
      ['new name.txt', 'renamed', 'old name.txt'],
    ]);
    expect(files[0]?.hunks[0]?.lines[0]).toMatchObject({ kind: 'add', newNo: 1, text: 'hello' });
  });

  it('marks binary files and skips their payload', () => {
    const files = parseDiff(
      [
        'diff --git a/logo.png b/logo.png',
        'new file mode 100644',
        'index 0000000..111',
        'GIT binary patch',
        'literal 12',
        'zcmZ?wbhEHb+++not a diff line',
        '',
        'diff --git a/a.txt b/a.txt',
        '--- a/a.txt',
        '+++ b/a.txt',
        '@@ -1 +1 @@',
        '-a',
        '+b',
      ].join('\n'),
    );
    expect(files[0]).toMatchObject({ path: 'logo.png', binary: true, additions: 0, hunks: [] });
    expect(files[1]).toMatchObject({ path: 'a.txt', binary: false, additions: 1 });
  });

  it('keeps the "no newline" marker as a note', () => {
    const [file] = parseDiff(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n',
    );
    expect(file?.hunks[0]?.lines.map((line) => line.kind)).toEqual(['del', 'note', 'add']);
  });

  it('returns nothing for an empty patch', () => {
    expect(parseDiff('')).toEqual([]);
  });
});
