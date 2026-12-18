import type { AgentName, ReadinessItem, RunEvent, UnfixedFinding } from '@openfix/shared';
import { errorMessage } from '../../platform/errors';
import type { LlmClient, LlmMessage } from '../llm/types';
import { compactMessages, OPENFIX_AUTHOR } from './conversation';
import type { ToolExecutor } from './tools';

export interface AgentDeps {
  agent: AgentName;
  llm: LlmClient;
  tools: ToolExecutor;
  emit(event: RunEvent): Promise<void>;
  pullUserMessages(): Promise<string[]>;
  isCancelled(): Promise<boolean>;
  /** Checked before every step; lets the worker pause when the operator wrote to the coordinator. */
  shouldYield?(): Promise<boolean>;
}

export interface AgentConfig {
  system: string;
  history: LlmMessage[];
  maxSteps: number;
  maxTokens: number;
  temperature: number;
  maxContextChars?: number;
  /**
   * An interactive agent talks to a person: a reply without tool calls ends its turn and waits for
   * the answer instead of being nudged to finish.
   */
  interactive?: boolean;
  /** Name of the tool that ends the agent's task (`finish` for the coordinator, `report` for the worker). */
  finishTool?: string;
  /**
   * Opt-in step budget: this many steps before the end the agent is told to wrap up, and on the
   * last step only the finish tool is offered, so a long investigation still delivers a result.
   */
  wrapUpSteps?: number;
}

export type AgentOutcome =
  | {
      kind: 'finished';
      success: boolean;
      summary: string;
      readiness?: ReadinessItem[];
      unfixed?: UnfixedFinding[];
    }
  | { kind: 'replied'; text: string }
  | { kind: 'yielded'; steps: number; lastText: string }
  | { kind: 'cancelled' }
  | { kind: 'max_steps' }
  | { kind: 'error'; message: string };

const MAX_NUDGES = 2;
const DEFAULT_CONTEXT_CHARS = 400_000;

export async function runAgent(deps: AgentDeps, config: AgentConfig): Promise<AgentOutcome> {
  const messages: LlmMessage[] = [...config.history];
  const maxContext = config.maxContextChars ?? DEFAULT_CONTEXT_CHARS;
  let nudges = 0;

  const { agent } = deps;
  const finishTool = config.finishTool ?? 'finish';
  let lastText = '';

  const say = async (text: string): Promise<void> => {
    messages.push({ role: 'user', text });
    await deps.emit({ type: 'user', text, author: OPENFIX_AUTHOR, agent });
  };

  const wrapUpAt =
    config.wrapUpSteps !== undefined ? Math.min(config.wrapUpSteps, config.maxSteps - 1) : 0;

  for (let step = 0; step < config.maxSteps; step += 1) {
    if (await deps.isCancelled()) return { kind: 'cancelled' };
    if (deps.shouldYield && (await deps.shouldYield())) {
      return { kind: 'yielded', steps: step, lastText };
    }
    for (const text of await deps.pullUserMessages()) messages.push({ role: 'user', text });

    const remaining = config.maxSteps - step;
    const lastStep = config.wrapUpSteps !== undefined && remaining === 1;
    if (wrapUpAt > 1 && remaining === wrapUpAt) {
      await say(
        `Budget: ${remaining} steps are left. Stop investigating, call ${finishTool} within the next few steps and report what you found. Say what you could not check instead of searching further.`,
      );
    } else if (lastStep) {
      await say(
        `This is your last step. Only ${finishTool} is available now: call it with what you know.`,
      );
    }
    const available = deps.tools.definitions();
    const finishOnly = lastStep ? available.filter((tool) => tool.name === finishTool) : [];

    let response;
    try {
      response = await deps.llm.complete({
        system: config.system,
        messages: compactMessages(messages, maxContext),
        tools: finishOnly.length > 0 ? finishOnly : available,
        maxTokens: config.maxTokens,
        temperature: config.temperature,
      });
    } catch (error) {
      return { kind: 'error', message: `LLM request failed: ${errorMessage(error)}` };
    }

    await deps.emit({ type: 'usage', ...response.usage, agent });
    if (response.text) {
      lastText = response.text;
      await deps.emit({ type: 'assistant', text: response.text, agent });
    }
    messages.push({ role: 'assistant', text: response.text, toolCalls: response.toolCalls });

    if (response.toolCalls.length === 0) {
      if (response.stopReason === 'max_tokens') {
        await say('Your reply was cut off. Continue by using the tools.');
        continue;
      }
      if (config.interactive && response.text.trim()) {
        return { kind: 'replied', text: response.text.trim() };
      }
      if (nudges < MAX_NUDGES) {
        nudges += 1;
        await say(
          `If the task is complete, call the ${finishTool} tool with a summary. Otherwise continue using the tools.`,
        );
        continue;
      }
      return {
        kind: 'finished',
        success: true,
        summary: response.text.trim() || 'The agent stopped without a summary.',
      };
    }
    nudges = 0;

    let finished: AgentOutcome | null = null;
    for (const call of response.toolCalls) {
      await deps.emit({
        type: 'tool_call',
        id: call.id,
        name: call.name,
        input: call.input,
        agent,
      });
      const result = await deps.tools.execute(call);
      await deps.emit({
        type: 'tool_result',
        id: call.id,
        output: result.output,
        isError: result.isError,
        agent,
      });
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        content: result.output,
        isError: result.isError,
      });
      if (result.finish && !finished) {
        finished = {
          kind: 'finished',
          success: result.finish.success,
          summary: result.finish.summary,
          ...(result.finish.readiness ? { readiness: result.finish.readiness } : {}),
          ...(result.finish.unfixed ? { unfixed: result.finish.unfixed } : {}),
        };
      }
    }
    if (finished) return finished;
  }
  return { kind: 'max_steps' };
}
