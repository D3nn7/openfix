import type { AnalysisTrace, DevTrace, FixSettings, RunEvent } from '@openfix/shared';
import type { SkillOrigin } from '../skills/skill';
import type { LlmRuntimeConfig } from '../settings/settings.service';

/** Longest transcript kept per analysis, and the longest single text inside it. */
export const MAX_TRANSCRIPT_EVENTS = 600;
export const MAX_FIELD_CHARS = 20_000;

/** Where a run keeps its traces (one per agent phase) in its metadata. */
export const DEV_TRACE_KEY = 'devTrace';
export const MAX_RUN_TRACES = 10;

const clamp = (text: string): string =>
  text.length > MAX_FIELD_CHARS
    ? `${text.slice(0, MAX_FIELD_CHARS)}\n… [${text.length - MAX_FIELD_CHARS} more characters left out]`
    : text;

function clampEvent(event: RunEvent): RunEvent {
  switch (event.type) {
    case 'assistant':
    case 'user':
    case 'note':
      return { ...event, text: clamp(event.text) };
    case 'tool_result':
      return { ...event, output: clamp(event.output) };
    case 'tool_call':
      return {
        ...event,
        input: Object.fromEntries(
          Object.entries(event.input).map(([key, value]) => [
            key,
            typeof value === 'string' ? clamp(value) : value,
          ]),
        ),
      };
    default:
      return event;
  }
}

export interface TraceInput {
  capturedAt: Date;
  llm: Pick<LlmRuntimeConfig, 'provider' | 'model' | 'maxTokens' | 'temperature'>;
  /** Complete system prompts keyed by agent. */
  prompts: Record<string, string>;
  fix: Pick<FixSettings, 'maxSteps' | 'commandTimeoutSeconds' | 'dockerTesting'>;
  skills: Array<{ name: string; origin: SkillOrigin }>;
}

export function buildTrace(input: TraceInput): DevTrace {
  return {
    capturedAt: input.capturedAt.toISOString(),
    model: {
      provider: input.llm.provider,
      model: input.llm.model,
      maxTokens: input.llm.maxTokens,
      temperature: input.llm.temperature,
    },
    prompts: input.prompts,
    limits: {
      maxSteps: input.fix.maxSteps,
      commandTimeoutSeconds: input.fix.commandTimeoutSeconds,
      dockerTesting: input.fix.dockerTesting,
    },
    skills: input.skills.map(({ name, origin }) => ({ name, origin })),
  };
}

/** Collects what an agent said and did so the transcript can be stored next to its result. */
export class TranscriptRecorder {
  private events: RunEvent[] = [];
  private trace: DevTrace | null = null;
  private truncated = false;

  setTrace(trace: DevTrace): void {
    this.trace = trace;
  }

  push(event: RunEvent): void {
    if (this.events.length >= MAX_TRANSCRIPT_EVENTS) {
      this.truncated = true;
      return;
    }
    this.events.push(clampEvent(event));
  }

  /** Null while the agent never started, for example when cloning failed. */
  snapshot(): AnalysisTrace | null {
    if (!this.trace) return null;
    return { trace: this.trace, events: [...this.events], truncated: this.truncated };
  }
}
