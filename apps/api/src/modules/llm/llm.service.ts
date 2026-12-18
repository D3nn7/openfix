import type { LlmInput, LlmProvider, LlmTestResult } from '@openfix/shared';
import { AppError, errorMessage } from '../../platform/errors';
import { HttpError, type FetchFn } from '../../platform/http/request';
import type { LlmRuntimeConfig, SettingsService } from '../settings/settings.service';
import { AnthropicClient } from './anthropic.client';
import { OpenAiClient } from './openai.client';
import type { LlmClient } from './types';

export function createLlmClient(config: LlmRuntimeConfig, fetchFn: FetchFn): LlmClient {
  const common = {
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    fetch: fetchFn,
  };
  const factories: Record<LlmProvider, () => LlmClient> = {
    anthropic: () => new AnthropicClient(common),
    openai: () => new OpenAiClient(common),
  };
  return factories[config.provider]();
}

export class LlmService {
  constructor(
    private readonly settings: SettingsService,
    private readonly fetchFn: FetchFn,
  ) {}

  async resolve(): Promise<{ client: LlmClient; config: LlmRuntimeConfig }> {
    const config = await this.settings.getLlmRuntime();
    if (!config)
      throw new AppError('llm_not_configured', 'Configure the LLM before starting fixes', 409);
    return { client: createLlmClient(config, this.fetchFn), config };
  }

  async test(input: Partial<LlmInput>): Promise<LlmTestResult> {
    const stored = await this.settings.getLlmRuntime();
    const current = await this.settings.getLlm();
    const apiKey = input.apiKey ?? stored?.apiKey;
    if (!apiKey) return { ok: false, message: 'No API key configured', latencyMs: null };
    const config: LlmRuntimeConfig = {
      provider: input.provider ?? current.provider,
      baseUrl: input.baseUrl ?? current.baseUrl,
      model: input.model ?? current.model,
      maxTokens: 32,
      temperature: input.temperature ?? current.temperature,
      apiKey,
    };
    const started = Date.now();
    try {
      const client = createLlmClient(config, this.fetchFn);
      const response = await client.complete({
        system: 'You are a connectivity probe.',
        messages: [{ role: 'user', text: 'Reply with the single word: ok' }],
        tools: [],
        maxTokens: 32,
        temperature: 0,
      });
      return {
        ok: true,
        message: `Model replied: ${response.text.trim().slice(0, 80) || '(empty)'}`,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      const detail =
        error instanceof HttpError
          ? `${error.message}: ${error.body.slice(0, 200)}`
          : errorMessage(error);
      return { ok: false, message: detail, latencyMs: Date.now() - started };
    }
  }
}
