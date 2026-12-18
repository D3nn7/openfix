import { z } from 'zod';
import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';
import type { LlmClient, LlmMessage, LlmRequest, LlmResponse, ToolCall } from './types';

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                function: z.object({ name: z.string(), arguments: z.string().nullish() }),
              }),
            )
            .nullish(),
        }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .nullish(),
});

export interface OpenAiClientOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch: FetchFn;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class OpenAiClient implements LlmClient {
  constructor(private readonly options: OpenAiClientOptions) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: [
        { role: 'system', content: request.system },
        ...request.messages.map(toWireMessage),
      ],
      temperature: request.temperature,
      max_tokens: request.maxTokens,
    };
    if (request.tools.length > 0) {
      body['tools'] = request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      }));
    }
    const payload = await this.send(body, request.signal);
    return parseResponse(payload);
  }

  private async send(
    body: Record<string, unknown>,
    signal: AbortSignal | undefined,
  ): Promise<unknown> {
    const adjusted = { ...body };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await requestJson({
          fetch: this.options.fetch,
          url: `${this.options.baseUrl}/chat/completions`,
          method: 'POST',
          headers: { authorization: `Bearer ${this.options.apiKey}` },
          body: adjusted,
          timeoutMs: this.options.timeoutMs ?? 180_000,
          signal,
          retries: 3,
          ...(this.options.sleep ? { sleep: this.options.sleep } : {}),
        });
        return response.json;
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 400) throw error;
        const text = error.body.toLowerCase();
        if (text.includes('max_completion_tokens') && 'max_tokens' in adjusted) {
          adjusted['max_completion_tokens'] = adjusted['max_tokens'];
          delete adjusted['max_tokens'];
        } else if (text.includes('temperature') && 'temperature' in adjusted) {
          delete adjusted['temperature'];
        } else {
          throw error;
        }
      }
    }
    throw new Error('LLM request rejected after parameter adjustments');
  }
}

function toWireMessage(message: LlmMessage): Record<string, unknown> {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.text };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.text || null,
        ...(message.toolCalls.length > 0
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.input) },
              })),
            }
          : {}),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
}

function parseResponse(payload: unknown): LlmResponse {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) throw new Error('Unexpected response from OpenAI-compatible endpoint');
  const choice = parsed.data.choices[0];
  if (!choice) throw new Error('Empty response from OpenAI-compatible endpoint');
  const toolCalls: ToolCall[] = (choice.message.tool_calls ?? []).map((call) => {
    const raw = call.function.arguments ?? '';
    try {
      const input = raw.trim() ? (JSON.parse(raw) as unknown) : {};
      if (input && typeof input === 'object' && !Array.isArray(input)) {
        return { id: call.id, name: call.function.name, input: input as Record<string, unknown> };
      }
      return {
        id: call.id,
        name: call.function.name,
        input: {},
        inputError: 'Arguments must be a JSON object',
      };
    } catch {
      return {
        id: call.id,
        name: call.function.name,
        input: {},
        inputError: 'Arguments are not valid JSON',
      };
    }
  });
  const reason = choice.finish_reason;
  return {
    text: choice.message.content ?? '',
    toolCalls,
    stopReason:
      toolCalls.length > 0
        ? 'tool_use'
        : reason === 'length'
          ? 'max_tokens'
          : reason === 'stop'
            ? 'end'
            : 'other',
    usage: {
      inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
      outputTokens: parsed.data.usage?.completion_tokens ?? 0,
    },
  };
}
