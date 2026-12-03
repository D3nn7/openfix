import type { RunEvent } from '@openfix/shared';
import { errorMessage } from '../../platform/errors';
import type { LlmClient, LlmMessage } from '../llm/types';
import { compactMessages, OPENFIX_AUTHOR } from './conversation';
import type { ToolExecutor } from './tools';

export interface AgentDeps {
  llm: LlmClient;
  tools: ToolExecutor;
  emit(event: RunEvent): Promise<void>;
  pullUserMessages(): Promise<string[]>;
  isCancelled(): Promise<boolean>;
}

export interface AgentConfig {
  system: string;
  history: LlmMessage[];
  maxSteps: number;
  maxTokens: number;
  temperature: number;
  maxContextChars?: number;
}

export type AgentOutcome =
  | { kind: 'finished'; success: boolean; summary: string }
  | { kind: 'cancelled' }
  | { kind: 'max_steps' }
  | { kind: 'error'; message: string };

const MAX_NUDGES = 2;
const DEFAULT_CONTEXT_CHARS = 400_000;

export async function runAgent(deps: AgentDeps, config: AgentConfig): Promise<AgentOutcome> {
  const messages: LlmMessage[] = [...config.history];
  const maxContext = config.maxContextChars ?? DEFAULT_CONTEXT_CHARS;
  let nudges = 0;

  const say = async (text: string): Promise<void> => {
    messages.push({ role: 'user', text });
    await deps.emit({ type: 'user', text, author: OPENFIX_AUTHOR });
  };

  for (let step = 0; step < config.maxSteps; step += 1) {
    if (await deps.isCancelled()) return { kind: 'cancelled' };
    for (const text of await deps.pullUserMessages()) messages.push({ role: 'user', text });

    let response;
    try {
      response = await deps.llm.complete({
        system: config.system,
        messages: compactMessages(messages, maxContext),
        tools: deps.tools.definitions(),
        maxTokens: config.maxTokens,
        temperature: config.temperature,
      });
    } catch (error) {
      return { kind: 'error', message: `LLM request failed: ${errorMessage(error)}` };
    }

    await deps.emit({ type: 'usage', ...response.usage });
    if (response.text) await deps.emit({ type: 'assistant', text: response.text });
    messages.push({ role: 'assistant', text: response.text, toolCalls: response.toolCalls });

    if (response.toolCalls.length === 0) {
      if (response.stopReason === 'max_tokens') {
        await say('Your reply was cut off. Continue by using the tools.');
        continue;
      }
      if (nudges < MAX_NUDGES) {
        nudges += 1;
        await say(
          'If the task is complete, call the finish tool with a summary. Otherwise continue using the tools.',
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
      await deps.emit({ type: 'tool_call', id: call.id, name: call.name, input: call.input });
      const result = await deps.tools.execute(call);
      await deps.emit({
        type: 'tool_result',
        id: call.id,
        output: result.output,
        isError: result.isError,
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
        };
      }
    }
    if (finished) return finished;
  }
  return { kind: 'max_steps' };
}
