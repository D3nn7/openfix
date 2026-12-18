import type { LlmClient, LlmRequest, LlmResponse } from '../modules/llm/types';

const usage = { inputTokens: 10, outputTokens: 5 };

/** Answers requests from a fixed script, in order, and records what it was asked. */
export class ScriptedLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Array<Partial<LlmResponse> | Error>) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    const index = this.requests.length;
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.script[index];
    if (!next) throw new Error('script exhausted');
    if (next instanceof Error) throw next;
    return { text: '', toolCalls: [], stopReason: 'tool_use', usage, ...next };
  }
}

export const toolStep = (
  id: string,
  name: string,
  input: Record<string, unknown>,
  text = '',
): Partial<LlmResponse> => ({ text, toolCalls: [{ id, name, input }] });

export const LLM_CONFIG = {
  provider: 'openai' as const,
  baseUrl: 'https://llm.example/v1',
  model: 'test-model',
  maxTokens: 1000,
  temperature: 0,
  apiKey: 'sk-test',
};
