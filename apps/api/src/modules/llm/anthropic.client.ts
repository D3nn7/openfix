import { z } from 'zod';
import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';
import type { LlmClient, LlmMessage, LlmRequest, LlmResponse, ToolCall } from './types';

const responseSchema = z.object({
  content: z.array(
    z.union([
      z.object({ type: z.literal('text'), text: z.string() }),
      z.object({
        type: z.literal('tool_use'),
        id: z.string(),
        name: z.string(),
        input: z.record(z.string(), z.unknown()),
      }),
      z.object({ type: z.string() }).passthrough(),
    ]),
  ),
  stop_reason: z.string().nullish(),
  usage: z
    .object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() })
    .nullish(),
});

export interface AnthropicClientOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch: FetchFn;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

type Block = Record<string, unknown>;
type WireMessage = { role: 'user' | 'assistant'; content: Block[] };

export class AnthropicClient implements LlmClient {
  constructor(private readonly options: AnthropicClientOptions) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const body: Record<string, unknown> = {
      model: this.options.model,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      system: request.system,
      messages: toWireMessages(request.messages),
    };
    if (request.tools.length > 0) {
      body['tools'] = request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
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
    const base = this.options.baseUrl.endsWith('/v1')
      ? this.options.baseUrl
      : `${this.options.baseUrl}/v1`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await requestJson({
          fetch: this.options.fetch,
          url: `${base}/messages`,
          method: 'POST',
          headers: { 'x-api-key': this.options.apiKey, 'anthropic-version': '2023-06-01' },
          body: adjusted,
          timeoutMs: this.options.timeoutMs ?? 180_000,
          signal,
          retries: 3,
          ...(this.options.sleep ? { sleep: this.options.sleep } : {}),
        });
        return response.json;
      } catch (error) {
        if (
          error instanceof HttpError &&
          error.status === 400 &&
          error.body.toLowerCase().includes('temperature') &&
          'temperature' in adjusted
        ) {
          delete adjusted['temperature'];
          continue;
        }
        throw error;
      }
    }
    throw new Error('LLM request rejected after parameter adjustments');
  }
}

function toWireMessages(messages: LlmMessage[]): WireMessage[] {
  const wire: WireMessage[] = [];
  let pendingResults: Block[] = [];
  let pendingTexts: Block[] = [];

  const flushUser = (): void => {
    const content = [...pendingResults, ...pendingTexts];
    if (content.length > 0) wire.push({ role: 'user', content });
    pendingResults = [];
    pendingTexts = [];
  };

  for (const message of messages) {
    if (message.role === 'user') {
      pendingTexts.push({ type: 'text', text: message.text });
    } else if (message.role === 'tool') {
      pendingResults.push({
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content,
        ...(message.isError ? { is_error: true } : {}),
      });
    } else {
      flushUser();
      const content: Block[] = [];
      if (message.text) content.push({ type: 'text', text: message.text });
      for (const call of message.toolCalls) {
        content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      }
      if (content.length > 0) wire.push({ role: 'assistant', content });
    }
  }
  flushUser();
  return wire;
}

function parseResponse(payload: unknown): LlmResponse {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) throw new Error('Unexpected response from Anthropic endpoint');
  let text = '';
  const toolCalls: ToolCall[] = [];
  for (const block of parsed.data.content) {
    if (block.type === 'text' && 'text' in block && typeof block.text === 'string') {
      text += block.text;
    } else if (block.type === 'tool_use' && 'id' in block && 'name' in block && 'input' in block) {
      toolCalls.push({
        id: String(block.id),
        name: String(block.name),
        input: block.input as Record<string, unknown>,
      });
    }
  }
  const reason = parsed.data.stop_reason;
  return {
    text,
    toolCalls,
    stopReason:
      toolCalls.length > 0
        ? 'tool_use'
        : reason === 'max_tokens'
          ? 'max_tokens'
          : reason === 'end_turn' || reason === 'stop_sequence'
            ? 'end'
            : 'other',
    usage: {
      inputTokens: parsed.data.usage?.input_tokens ?? 0,
      outputTokens: parsed.data.usage?.output_tokens ?? 0,
    },
  };
}
