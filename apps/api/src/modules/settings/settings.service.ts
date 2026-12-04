import {
  autofixSchema,
  DEFAULT_AUTOFIX,
  DEFAULT_FINDINGS_SETTINGS,
  DEFAULT_FIX,
  DEFAULT_LLM,
  DEFAULT_SCHEDULE,
  DEFAULT_SYSTEM_PROMPT,
  findingsSettingsSchema,
  fixSchema,
  llmSchema,
  promptSchema,
  scheduleSchema,
  type AutofixSettings,
  type FindingsSettings,
  type FixSettings,
  type LlmInput,
  type LlmProvider,
  type LlmSettings,
  type ScheduleSettings,
} from '@openfix/shared';
import { z } from 'zod';
import type { SettingsStore } from '../../platform/settings/settings.store';

const KEYS = {
  schedule: 'schedule',
  autofix: 'autofix',
  findings: 'findings',
  fix: 'fix',
  llm: 'llm',
  llmApiKey: 'llm.apiKey',
  prompt: 'prompt',
  onboardingCompleted: 'onboarding.completed',
} as const;

const llmStoredSchema = llmSchema.omit({ hasApiKey: true });

export interface LlmRuntimeConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  maxTokens: number;
  temperature: number;
  apiKey: string;
}

export class SettingsService {
  constructor(private readonly store: SettingsStore) {}

  getSchedule(): Promise<ScheduleSettings> {
    return this.store.getJson(KEYS.schedule, scheduleSchema, DEFAULT_SCHEDULE);
  }

  async setSchedule(value: ScheduleSettings): Promise<ScheduleSettings> {
    await this.store.setJson(KEYS.schedule, value);
    return value;
  }

  getAutofix(): Promise<AutofixSettings> {
    return this.store.getJson(KEYS.autofix, autofixSchema, DEFAULT_AUTOFIX);
  }

  async setAutofix(value: AutofixSettings): Promise<AutofixSettings> {
    await this.store.setJson(KEYS.autofix, value);
    return value;
  }

  getFindings(): Promise<FindingsSettings> {
    return this.store.getJson(KEYS.findings, findingsSettingsSchema, DEFAULT_FINDINGS_SETTINGS);
  }

  async setFindings(value: FindingsSettings): Promise<FindingsSettings> {
    await this.store.setJson(KEYS.findings, value);
    return value;
  }

  async separateNoFix(): Promise<boolean> {
    return (await this.getFindings()).separateNoFix;
  }

  getFix(): Promise<FixSettings> {
    return this.store.getJson(KEYS.fix, fixSchema, DEFAULT_FIX);
  }

  async setFix(value: FixSettings): Promise<FixSettings> {
    await this.store.setJson(KEYS.fix, value);
    return value;
  }

  async getLlm(): Promise<LlmSettings> {
    const stored = await this.store.getJson(KEYS.llm, llmStoredSchema, DEFAULT_LLM);
    return { ...stored, hasApiKey: await this.store.has(KEYS.llmApiKey) };
  }

  async getLlmRuntime(): Promise<LlmRuntimeConfig | null> {
    const apiKey = await this.store.getSecret(KEYS.llmApiKey);
    if (!apiKey) return null;
    const stored = await this.store.getJson(KEYS.llm, llmStoredSchema, DEFAULT_LLM);
    return { ...stored, apiKey };
  }

  async setLlm(input: LlmInput): Promise<LlmSettings> {
    const { apiKey, ...rest } = input;
    await this.store.setJson(KEYS.llm, rest);
    if (apiKey) await this.store.setSecret(KEYS.llmApiKey, apiKey);
    return this.getLlm();
  }

  async getSystemPrompt(): Promise<string> {
    const stored = await this.store.getJson(KEYS.prompt, promptSchema, {
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
    });
    return stored.systemPrompt;
  }

  async setSystemPrompt(systemPrompt: string): Promise<string> {
    await this.store.setJson(KEYS.prompt, { systemPrompt });
    return systemPrompt;
  }

  async isOnboardingCompleted(): Promise<boolean> {
    const stored = await this.store.getJson(
      KEYS.onboardingCompleted,
      z.object({ value: z.boolean() }),
      { value: false },
    );
    return stored.value;
  }

  async completeOnboarding(): Promise<void> {
    await this.store.setJson(KEYS.onboardingCompleted, { value: true });
  }
}
