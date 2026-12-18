import {
  PLATFORM_AUTHORS,
  agentOf,
  type DiagnosticFlag,
  type Diagnostics,
  type RunEvent,
} from '@openfix/shared';

export interface DiagnosticsInput {
  kind: 'run' | 'analysis';
  events: readonly RunEvent[];
  status: string;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** For analyses: the transcript was stored (developer mode was on). */
  hasTranscript?: boolean;
  /** Flags the caller worked out from data outside the events. */
  extraFlags?: DiagnosticFlag[];
}

const increment = (counts: Record<string, number>, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const REPEAT_THRESHOLD = 3;
const ERROR_RATE_MIN_CALLS = 5;
const ERROR_RATE_LIMIT = 0.3;
const LONG_RUN_SECONDS = 20 * 60;

function repeated(counts: Map<string, number>): Array<[string, number]> {
  return [...counts].filter(([, count]) => count >= REPEAT_THRESHOLD);
}

const shorten = (text: string, length = 80): string =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

export function diagnose(input: DiagnosticsInput): Diagnostics {
  const steps: Record<string, number> = {};
  const byName: Record<string, number> = {};
  const errorsByName: Record<string, number> = {};
  const callNames = new Map<string, string>();
  const commands = new Map<string, number>();
  const errorTexts = new Map<string, number>();
  let total = 0;
  let errors = 0;
  let delegations = 0;
  let operatorMessages = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let readiness = false;

  for (const event of input.events) {
    switch (event.type) {
      case 'assistant':
        increment(steps, agentOf(event) ?? 'coordinator');
        break;
      case 'tool_call': {
        total += 1;
        increment(byName, event.name);
        callNames.set(event.id, event.name);
        if (event.name === 'delegate') delegations += 1;
        const command = event.input['command'];
        if (event.name === 'bash' && typeof command === 'string') {
          commands.set(command, (commands.get(command) ?? 0) + 1);
        }
        break;
      }
      case 'tool_result':
        if (event.isError) {
          errors += 1;
          const name = callNames.get(event.id) ?? 'unknown';
          increment(errorsByName, name);
          const key = `${name}: ${event.output.slice(0, 120)}`;
          errorTexts.set(key, (errorTexts.get(key) ?? 0) + 1);
        }
        break;
      case 'user':
        if (!PLATFORM_AUTHORS.includes(event.author)) operatorMessages += 1;
        break;
      case 'usage':
        inputTokens += event.inputTokens;
        outputTokens += event.outputTokens;
        break;
      case 'readiness':
        readiness = true;
        break;
      default:
        break;
    }
  }

  const durationSeconds =
    input.startedAt && input.finishedAt
      ? Math.max(0, Math.round((Date.parse(input.finishedAt) - Date.parse(input.startedAt)) / 1000))
      : null;

  const flags: DiagnosticFlag[] = [];
  const flag = (code: string, severity: DiagnosticFlag['severity'], message: string): void => {
    flags.push({ code, severity, message });
  };

  if (input.status === 'failed') {
    flag('failed', 'warn', input.error ? `Failed: ${shorten(input.error, 200)}` : 'Failed');
  }
  if (input.error && /step limit/i.test(input.error)) {
    flag('step_limit', 'warn', 'The agent ran out of steps before it finished');
  }
  if (input.kind === 'analysis' && input.error && /without a result/i.test(input.error)) {
    flag('no_conclusion', 'warn', 'The analysis ended without calling conclude');
  }
  if (total >= ERROR_RATE_MIN_CALLS && errors / total > ERROR_RATE_LIMIT) {
    flag(
      'tool_error_rate',
      'warn',
      `${errors} of ${total} tool calls failed (${Math.round((errors / total) * 100)}%)`,
    );
  }
  for (const [text, count] of repeated(errorTexts)) {
    flag(
      'repeated_tool_error',
      'warn',
      `The same tool error happened ${count} times: ${shorten(text)}`,
    );
  }
  for (const [command, count] of repeated(commands)) {
    flag('repeated_command', 'info', `The same command ran ${count} times: ${shorten(command)}`);
  }
  if (durationSeconds !== null && durationSeconds > LONG_RUN_SECONDS) {
    flag('long_running', 'info', `Took ${Math.round(durationSeconds / 60)} minutes`);
  }
  if (
    input.kind === 'run' &&
    ['completed', 'merged', 'closed', 'awaiting_approval'].includes(input.status) &&
    !readiness
  ) {
    flag('no_readiness', 'info', 'The run finished without a production-readiness report');
  }
  if (input.kind === 'analysis' && input.hasTranscript === false) {
    flag('no_transcript', 'info', 'Developer mode was off, so only the result was kept');
  }
  flags.push(...(input.extraFlags ?? []));

  return {
    durationSeconds,
    steps,
    toolCalls: { total, byName, errors, errorsByName },
    tokens: { input: inputTokens, output: outputTokens },
    delegations,
    operatorMessages,
    flags,
  };
}
