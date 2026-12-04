import type { SkillDiff } from '@openfix/shared';

const CONTEXT = 3;
/** Beyond this many edits per file the exact diff is skipped and the file is shown replaced. */
const MAX_EDITS = 1000;

type Op = { kind: 'eq' | 'add' | 'del'; text: string };

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Myers O(ND) shortest edit script; returns null when the files differ too much. */
function myers(a: string[], b: string[]): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))
          ? (v[offset + k + 1] ?? 0)
          : (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d -= 1) {
    const previous = trace[d] as Int32Array;
    const k = x - y;
    const down =
      k === -d || (k !== d && (previous[offset + k - 1] ?? 0) < (previous[offset + k + 1] ?? 0));
    const previousK = down ? k + 1 : k - 1;
    const previousX = previous[offset + previousK] ?? 0;
    const previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      x -= 1;
      y -= 1;
      ops.push({ kind: 'eq', text: a[x] ?? '' });
    }
    if (down) {
      y -= 1;
      ops.push({ kind: 'add', text: b[y] ?? '' });
    } else {
      x -= 1;
      ops.push({ kind: 'del', text: a[x] ?? '' });
    }
  }
  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    ops.push({ kind: 'eq', text: a[x] ?? '' });
  }
  return ops.reverse();
}

function replaceAll(a: string[], b: string[]): Op[] {
  return [
    ...a.map((text): Op => ({ kind: 'del', text })),
    ...b.map((text): Op => ({ kind: 'add', text })),
  ];
}

function hunksOf(ops: Op[]): string[] {
  const changed = ops.flatMap((op, index) => (op.kind === 'eq' ? [] : [index]));
  if (changed.length === 0) return [];
  const ranges: Array<[number, number]> = [];
  for (const index of changed) {
    const start = Math.max(0, index - CONTEXT);
    const end = Math.min(ops.length - 1, index + CONTEXT);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges.map(([start, end]) => {
    let oldStart = 1;
    let newStart = 1;
    for (const op of ops.slice(0, start)) {
      if (op.kind !== 'add') oldStart += 1;
      if (op.kind !== 'del') newStart += 1;
    }
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter((op) => op.kind !== 'add').length;
    const newCount = slice.filter((op) => op.kind !== 'del').length;
    const body = slice.map(
      (op) => `${op.kind === 'add' ? '+' : op.kind === 'del' ? '-' : ' '}${op.text}`,
    );
    return [
      `@@ -${oldCount === 0 ? oldStart - 1 : oldStart},${oldCount} +${newCount === 0 ? newStart - 1 : newStart},${newCount} @@`,
      ...body,
    ].join('\n');
  });
}

export type SkillFiles = Record<string, string>;

/** Git-style patch between two versions of a skill (every file the agents can read). */
export function diffSkillFiles(
  from: SkillFiles,
  to: SkillFiles,
): Pick<SkillDiff, 'patch' | 'files'> {
  const paths = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort((a, b) =>
    a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b),
  );
  const files: SkillDiff['files'] = [];
  const parts: string[] = [];
  for (const path of paths) {
    const before = from[path];
    const after = to[path];
    if (before === after) continue;
    const a = splitLines(before ?? '');
    const b = splitLines(after ?? '');
    const ops = myers(a, b) ?? replaceAll(a, b);
    const hunks = hunksOf(ops);
    const additions = ops.filter((op) => op.kind === 'add').length;
    const deletions = ops.filter((op) => op.kind === 'del').length;
    const status = before === undefined ? 'added' : after === undefined ? 'removed' : 'modified';
    files.push({ path, status, additions, deletions });
    const header = [`diff --git a/${path} b/${path}`];
    if (status === 'added') header.push('new file mode 100644');
    if (status === 'removed') header.push('deleted file mode 100644');
    header.push(
      status === 'added' ? '--- /dev/null' : `--- a/${path}`,
      status === 'removed' ? '+++ /dev/null' : `+++ b/${path}`,
    );
    parts.push([...header, ...hunks].join('\n'));
  }
  return { patch: parts.length > 0 ? `${parts.join('\n')}\n` : '', files };
}
