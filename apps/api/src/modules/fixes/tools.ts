import path from 'node:path';
import {
  MAX_READINESS_ITEMS,
  MAX_VERDICTS,
  readinessItemSchema,
  unfixedFindingSchema,
  type ReadinessItem,
  type UnfixedFinding,
} from '@openfix/shared';
import { z } from 'zod';
import type { ToolCall, ToolDefinition } from '../llm/types';
import { WORKSPACE, type SandboxRuntime } from '../sandbox/sandbox.runtime';
import type { SkillReader } from '../skills/skill';
import { CONTEXT_DIR } from './deployment-context';
import { DOCKER_TOOL_DEFINITIONS, type DockerTesting } from './docker-tools';
import { truncateMiddle } from './text';

export interface ToolResult {
  output: string;
  isError: boolean;
  finish?: {
    success: boolean;
    summary: string;
    readiness?: ReadinessItem[];
    unfixed?: UnfixedFinding[];
  };
}

export interface ToolExecutor {
  definitions(): ToolDefinition[];
  execute(call: ToolCall): Promise<ToolResult>;
}

export interface ToolContext {
  runtime: SandboxRuntime;
  sandbox: string;
  commandTimeoutSeconds: number;
  skills?: SkillReader | undefined;
  /** Docker build/run for the worker; absent when Docker testing is off. */
  docker?: DockerTesting | undefined;
}

export interface CoordinatorToolContext {
  runtime: SandboxRuntime;
  sandbox: string;
  baseSha: string;
  skills?: SkillReader | undefined;
  /** Hands a task to the worker and resolves with the worker's report. */
  delegate(task: string): Promise<{ output: string; isError: boolean }>;
}

export const PATCH_EXCLUDES = [
  ':(exclude,glob)**/node_modules/**',
  ':(exclude,glob)**/.venv/**',
  ':(exclude,glob)**/__pycache__/**',
];

const MAX_OUTPUT_CHARS = 16_000;
const MAX_READ_BYTES = 256 * 1024;
const MAX_LIST_ENTRIES = 400;

const bashInput = z.object({
  command: z.string().min(1),
  timeout_seconds: z.number().int().min(1).optional(),
});
const readInput = z.object({
  path: z.string().min(1),
  start_line: z.number().int().min(1).optional(),
  end_line: z.number().int().min(1).optional(),
});
const writeInput = z.object({ path: z.string().min(1), content: z.string() });
const editInput = z.object({
  path: z.string().min(1),
  old_string: z.string().min(1),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
});
const listInput = z.object({
  path: z.string().optional(),
  max_depth: z.number().int().min(1).max(8).optional(),
});
const finishInput = z.object({ success: z.boolean(), summary: z.string().min(1) });
const coordinatorFinishInput = finishInput.extend({
  readiness: z.array(readinessItemSchema).max(MAX_READINESS_ITEMS).optional(),
  unfixed: z.array(unfixedFindingSchema).max(MAX_VERDICTS).optional(),
});
const readSkillInput = z.object({
  name: z.string().trim().min(1).max(80),
  file: z.string().trim().min(1).max(200).optional(),
});
const MAX_SKILL_OUTPUT_CHARS = 30_000;
const delegateInput = z.object({ task: z.string().trim().min(1).max(12_000) });

const BASE_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'bash',
    description:
      'Run a shell command in /workspace (bash -lc). Use for builds, tests, package managers, git inspection. Output is truncated.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command to run.' },
        timeout_seconds: {
          type: 'integer',
          description: 'Optional timeout, capped by the platform limit.',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'read_file',
    description:
      'Read a text file with line numbers. Relative paths are resolved against /workspace. /openfix/context (platform facts, read-only) can be read too.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start_line: { type: 'integer' },
        end_line: { type: 'integer' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description:
      'Create or overwrite a file with the given content. Parent directories are created.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Replace text in a file. old_string must match exactly once unless replace_all is true. Prefer this over rewriting files.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        old_string: { type: 'string' },
        new_string: { type: 'string' },
        replace_all: { type: 'boolean' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'list_files',
    description: 'List files and directories (ignores .git and node_modules).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, max_depth: { type: 'integer' } },
    },
  },
];

export const byName = (name: string): ToolDefinition => {
  const found = BASE_DEFINITIONS.find((definition) => definition.name === name);
  if (!found) throw new Error(`Unknown tool definition: ${name}`);
  return found;
};

export const READ_SKILL_DEFINITION: ToolDefinition = {
  name: 'read_skill',
  description:
    'Load a skill (playbook) from the skill catalog in your instructions: returns its instructions, or one of its extra files when `file` is given. Load a skill when its description matches your task.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Skill name from the catalog.' },
      file: { type: 'string', description: 'Optional extra file of the skill, as listed.' },
    },
    required: ['name'],
  },
};

const WORKER_DEFINITIONS: ToolDefinition[] = [
  ...BASE_DEFINITIONS,
  {
    name: 'report',
    description:
      'Report the result of your task to the coordinator. Call exactly once when the task is done and verified, or when you are blocked. The coordinator reads your summary, nobody else.',
    inputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        summary: {
          type: 'string',
          description:
            'What you changed (files), how you verified it (commands and results), and anything the coordinator should know.',
        },
      },
      required: ['success', 'summary'],
    },
  },
];

const COORDINATOR_DEFINITIONS: ToolDefinition[] = [
  byName('read_file'),
  byName('list_files'),
  {
    name: 'show_changes',
    description:
      "Show the current changes in the workspace compared to the base commit (stat and patch). Use it to review the worker's result.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'delegate',
    description:
      'Hand a task to the worker, who edits files and runs commands in the sandbox. Blocks until the worker reports back and returns the report. The worker keeps its context between tasks, so follow-ups can be short. The task must be self-contained: what to change, where, and how to verify.',
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The task for the worker.' } },
      required: ['task'],
    },
  },
  {
    name: 'finish',
    description:
      'Finish the run. Call once when the fix is complete and reviewed, or when it cannot be fixed safely. The platform then collects the changes.',
    inputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        summary: {
          type: 'string',
          description: 'What was wrong, what changed, how it was verified, remaining risks.',
        },
        readiness: {
          type: 'array',
          description:
            'Production-readiness report: one entry per check you looked at. Shown in the pull request.',
          items: {
            type: 'object',
            properties: {
              check: { type: 'string', description: 'Short name, e.g. "Runs as non-root user".' },
              status: { type: 'string', enum: ['pass', 'fail', 'skipped', 'recommended'] },
              note: { type: 'string', description: 'One line: evidence or next step.' },
            },
            required: ['check', 'status'],
          },
        },
        unfixed: {
          type: 'array',
          description:
            'Vulnerabilities from the task that you deliberately did not fix because they cannot be fixed safely in this repository (for example the fixed version needs a major upgrade of a parent package, or only a peer-dependency override would help). One entry per finding with its number from the task and the concrete reason. The platform shows them as not fixable and does not retry them.',
          items: {
            type: 'object',
            properties: {
              finding: { type: 'integer', description: 'Number of the finding in the task.' },
              reason: { type: 'string', description: 'One or two sentences, concrete.' },
            },
            required: ['finding', 'reason'],
          },
        },
      },
      required: ['success', 'summary'],
    },
  },
];

/**
 * Maps a tool path into the sandbox. Writing is limited to /workspace and /tmp; reading may also
 * look at the read-only platform context in /openfix/context.
 */
export function resolveSandboxPath(input: string, access: 'read' | 'write' = 'write'): string {
  const resolved = path.posix.isAbsolute(input)
    ? path.posix.normalize(input)
    : path.posix.join(WORKSPACE, input);
  const readableContext =
    access === 'read' && (resolved === CONTEXT_DIR || resolved.startsWith(`${CONTEXT_DIR}/`));
  if (
    resolved !== WORKSPACE &&
    !resolved.startsWith(`${WORKSPACE}/`) &&
    !resolved.startsWith('/tmp/') &&
    !readableContext
  ) {
    throw new Error(`Path must be inside ${WORKSPACE} or /tmp: ${input}`);
  }
  return resolved;
}

export type Handlers = Record<string, (input: unknown) => Promise<ToolResult>>;

export function buildExecutor(definitions: ToolDefinition[], handlers: Handlers): ToolExecutor {
  return {
    definitions: () => definitions,
    async execute(call) {
      const handler = handlers[call.name];
      if (!handler) return { output: `Unknown tool: ${call.name}`, isError: true };
      if (call.inputError)
        return { output: `Invalid tool input: ${call.inputError}`, isError: true };
      try {
        return await handler(call.input);
      } catch (error) {
        if (error instanceof z.ZodError) {
          const detail = error.issues
            .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
            .join('; ');
          return { output: `Invalid tool input: ${detail}`, isError: true };
        }
        return { output: error instanceof Error ? error.message : String(error), isError: true };
      }
    },
  };
}

export function createFileHandlers(context: Pick<ToolContext, 'runtime' | 'sandbox'>) {
  const { runtime, sandbox } = context;

  const readFile = async (raw: unknown): Promise<ToolResult> => {
    const input = readInput.parse(raw);
    const file = resolveSandboxPath(input.path, 'read');
    const content = await runtime.readFile(sandbox, file, MAX_READ_BYTES + 1);
    if (!content) return { output: `File not found: ${input.path}`, isError: true };
    if (content.includes(0)) return { output: 'Binary file, not shown.', isError: true };
    const oversize = content.length > MAX_READ_BYTES;
    const lines = content.subarray(0, MAX_READ_BYTES).toString('utf8').split('\n');
    const start = input.start_line ?? 1;
    const end = Math.min(input.end_line ?? lines.length, lines.length);
    const numbered = lines
      .slice(start - 1, end)
      .map((line, index) => `${String(start + index).padStart(6)}\t${line}`)
      .join('\n');
    return {
      output: truncateMiddle(
        numbered + (oversize ? '\n[file truncated at 256 KiB]' : ''),
        MAX_OUTPUT_CHARS,
      ),
      isError: false,
    };
  };

  const writeFile = async (raw: unknown): Promise<ToolResult> => {
    const input = writeInput.parse(raw);
    const file = resolveSandboxPath(input.path);
    await runtime.writeFile(sandbox, file, Buffer.from(input.content, 'utf8'));
    return {
      output: `Wrote ${Buffer.byteLength(input.content)} bytes to ${input.path}`,
      isError: false,
    };
  };

  const editFile = async (raw: unknown): Promise<ToolResult> => {
    const input = editInput.parse(raw);
    const file = resolveSandboxPath(input.path);
    const current = await runtime.readFile(sandbox, file, 10 * 1024 * 1024);
    if (!current) return { output: `File not found: ${input.path}`, isError: true };
    const text = current.toString('utf8');
    const occurrences = text.split(input.old_string).length - 1;
    if (occurrences === 0)
      return {
        output: 'old_string was not found. Re-read the file and match it exactly.',
        isError: true,
      };
    if (occurrences > 1 && !input.replace_all) {
      return {
        output: `old_string matches ${occurrences} places. Add context or set replace_all.`,
        isError: true,
      };
    }
    const updated = input.replace_all
      ? text.split(input.old_string).join(input.new_string)
      : text.replace(input.old_string, () => input.new_string);
    await runtime.writeFile(sandbox, file, Buffer.from(updated, 'utf8'));
    return {
      output: `Edited ${input.path} (${input.replace_all ? occurrences : 1} replacement${occurrences === 1 ? '' : 's'})`,
      isError: false,
    };
  };

  const listFiles = async (raw: unknown): Promise<ToolResult> => {
    const input = listInput.parse(raw);
    const directory = resolveSandboxPath(input.path ?? WORKSPACE, 'read');
    const result = await runtime.exec(
      sandbox,
      [
        'find',
        directory,
        '-maxdepth',
        String(input.max_depth ?? 2),
        '-not',
        '-path',
        '*/.git/*',
        '-not',
        '-path',
        '*/node_modules/*',
        '-not',
        '-name',
        '.git',
      ],
      { cwd: WORKSPACE, timeoutMs: 30_000 },
    );
    if (result.exitCode !== 0)
      return { output: result.stderr.trim() || 'Could not list files', isError: true };
    const entries = result.stdout.split('\n').filter(Boolean).sort();
    const shown = entries
      .slice(0, MAX_LIST_ENTRIES)
      .map((entry) => entry.replace(`${WORKSPACE}/`, ''));
    if (entries.length > shown.length) shown.push(`... ${entries.length - shown.length} more`);
    return { output: shown.join('\n'), isError: false };
  };

  return { readFile, writeFile, editFile, listFiles };
}

export function createReadSkill(skills: SkillReader): (raw: unknown) => Promise<ToolResult> {
  return async (raw) => {
    const input = readSkillInput.parse(raw);
    const catalog = await skills.catalog();
    const summary = catalog.find((entry) => entry.name === input.name);
    if (!summary) {
      const names = catalog.map((entry) => entry.name).join(', ') || 'none';
      return { output: `Unknown skill "${input.name}". Available: ${names}`, isError: true };
    }
    const content = await skills.read(input.name, input.file);
    if (content === null) {
      const files = summary.files.join(', ') || 'none';
      return {
        output: `Skill "${input.name}" has no file "${input.file ?? ''}". Files: ${files}`,
        isError: true,
      };
    }
    const footer =
      input.file === undefined && summary.files.length > 0
        ? `\n\n[extra files, load with read_skill name+file: ${summary.files.join(', ')}]`
        : '';
    return {
      output: `${truncateMiddle(content, MAX_SKILL_OUTPUT_CHARS)}${footer}`,
      isError: false,
    };
  };
}

export function createBashHandler(
  context: Pick<ToolContext, 'runtime' | 'sandbox' | 'commandTimeoutSeconds'>,
): (raw: unknown) => Promise<ToolResult> {
  const { runtime, sandbox } = context;
  return async (raw) => {
    const input = bashInput.parse(raw);
    const seconds = Math.min(
      input.timeout_seconds ?? context.commandTimeoutSeconds,
      context.commandTimeoutSeconds,
    );
    const result = await runtime.exec(sandbox, ['bash', '-lc', input.command], {
      cwd: WORKSPACE,
      timeoutMs: seconds * 1000,
    });
    const parts = [
      `exit code: ${result.exitCode ?? 'unknown'}${result.timedOut ? ` (timed out after ${seconds}s)` : ''}`,
    ];
    if (result.stdout.trim()) parts.push(`--- stdout ---\n${result.stdout.trimEnd()}`);
    if (result.stderr.trim()) parts.push(`--- stderr ---\n${result.stderr.trimEnd()}`);
    if (result.truncated) parts.push('[output was truncated by the platform]');
    return {
      output: truncateMiddle(parts.join('\n'), MAX_OUTPUT_CHARS),
      isError: result.exitCode !== 0,
    };
  };
}

export function createWorkerTools(context: ToolContext): ToolExecutor {
  const files = createFileHandlers(context);
  const bash = createBashHandler(context);

  const { docker } = context;
  const definitions = [
    ...WORKER_DEFINITIONS,
    ...(context.skills ? [READ_SKILL_DEFINITION] : []),
    ...(docker ? DOCKER_TOOL_DEFINITIONS : []),
  ];
  return buildExecutor(definitions, {
    bash,
    read_file: files.readFile,
    write_file: files.writeFile,
    edit_file: files.editFile,
    list_files: files.listFiles,
    ...(context.skills ? { read_skill: createReadSkill(context.skills) } : {}),
    ...(docker
      ? {
          docker_build: (raw: unknown) => docker.build(raw),
          docker_run: (raw: unknown) => docker.run(raw),
        }
      : {}),
    report: async (raw) => {
      const input = finishInput.parse(raw);
      return {
        output: 'Report delivered to the coordinator.',
        isError: false,
        finish: { success: input.success, summary: input.summary },
      };
    },
  });
}

export function createCoordinatorTools(context: CoordinatorToolContext): ToolExecutor {
  const { runtime, sandbox } = context;
  const files = createFileHandlers(context);
  const excludes = PATCH_EXCLUDES.map((entry) => `'${entry}'`).join(' ');

  const showChanges = async (): Promise<ToolResult> => {
    const git = 'git -c core.fsmonitor=false';
    const range = `--cached --no-color --no-ext-diff ${context.baseSha}`;
    const result = await runtime.exec(
      sandbox,
      [
        'bash',
        '-lc',
        `${git} add -A -- . ${excludes} && ${git} diff ${range} --stat -- . ${excludes} && ${git} diff ${range} -- . ${excludes}`,
      ],
      { cwd: WORKSPACE, timeoutMs: 60_000, maxOutputBytes: 2 * 1024 * 1024 },
    );
    if (result.exitCode !== 0)
      return {
        output: `Could not read the changes: ${result.stderr.trim().slice(0, 300)}`,
        isError: true,
      };
    if (!result.stdout.trim()) return { output: 'No changes yet.', isError: false };
    return { output: truncateMiddle(result.stdout, MAX_OUTPUT_CHARS), isError: false };
  };

  return buildExecutor(
    context.skills ? [...COORDINATOR_DEFINITIONS, READ_SKILL_DEFINITION] : COORDINATOR_DEFINITIONS,
    {
      read_file: files.readFile,
      list_files: files.listFiles,
      show_changes: showChanges,
      ...(context.skills ? { read_skill: createReadSkill(context.skills) } : {}),
      delegate: async (raw) => context.delegate(delegateInput.parse(raw).task),
      finish: async (raw) => {
        const input = coordinatorFinishInput.parse(raw);
        return {
          output: 'Finished.',
          isError: false,
          finish: {
            success: input.success,
            summary: input.summary,
            ...(input.readiness ? { readiness: input.readiness } : {}),
            ...(input.unfixed ? { unfixed: input.unfixed } : {}),
          },
        };
      },
    },
  );
}
