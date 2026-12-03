import path from 'node:path';
import { z } from 'zod';
import type { ToolCall, ToolDefinition } from '../llm/types';
import { WORKSPACE, type SandboxRuntime } from '../sandbox/sandbox.runtime';
import { truncateMiddle } from './text';

export interface ToolResult {
  output: string;
  isError: boolean;
  finish?: { success: boolean; summary: string };
}

export interface ToolExecutor {
  definitions(): ToolDefinition[];
  execute(call: ToolCall): Promise<ToolResult>;
}

export interface ToolContext {
  runtime: SandboxRuntime;
  sandbox: string;
  commandTimeoutSeconds: number;
}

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

const DEFINITIONS: ToolDefinition[] = [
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
      'Read a text file with line numbers. Relative paths are resolved against /workspace.',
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
  {
    name: 'finish',
    description:
      'Finish the task. Call exactly once when the fix is complete and verified, or when it cannot be fixed safely.',
    inputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        summary: {
          type: 'string',
          description: 'What was wrong, what changed, how it was verified, remaining risks.',
        },
      },
      required: ['success', 'summary'],
    },
  },
];

export function resolveSandboxPath(input: string): string {
  const resolved = path.posix.isAbsolute(input)
    ? path.posix.normalize(input)
    : path.posix.join(WORKSPACE, input);
  if (
    resolved !== WORKSPACE &&
    !resolved.startsWith(`${WORKSPACE}/`) &&
    !resolved.startsWith('/tmp/')
  ) {
    throw new Error(`Path must be inside ${WORKSPACE} or /tmp: ${input}`);
  }
  return resolved;
}

export function createSandboxTools(context: ToolContext): ToolExecutor {
  const { runtime, sandbox } = context;

  const bash = async (raw: unknown): Promise<ToolResult> => {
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

  const readFile = async (raw: unknown): Promise<ToolResult> => {
    const input = readInput.parse(raw);
    const file = resolveSandboxPath(input.path);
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
    const directory = resolveSandboxPath(input.path ?? WORKSPACE);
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

  const handlers: Record<string, (input: unknown) => Promise<ToolResult>> = {
    bash,
    read_file: readFile,
    write_file: writeFile,
    edit_file: editFile,
    list_files: listFiles,
    finish: async (raw) => {
      const input = finishInput.parse(raw);
      return {
        output: 'Finished.',
        isError: false,
        finish: { success: input.success, summary: input.summary },
      };
    },
  };

  return {
    definitions: () => DEFINITIONS,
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
