import {
  LLM_PROVIDER_DEFAULTS,
  llmInputSchema,
  type LlmProvider,
  type LlmSettings,
  type LlmTestResult,
} from '@openfix/shared';
import { useState } from 'react';
import { useSettingsActions } from '../api/hooks';
import { useDirty } from '../lib/useDirty';
import { validate } from '../lib/validate';
import { Button, Field, Input, Notice, Select, useToast } from '../ui';

export function LlmForm({ initial, onSaved }: { initial: LlmSettings; onSaved?: () => void }) {
  const { llm, llmTest } = useSettingsActions();
  const toast = useToast();
  const [form, setForm] = useState({
    provider: initial.provider,
    baseUrl: initial.baseUrl,
    model: initial.model,
    maxTokens: String(initial.maxTokens),
    temperature: String(initial.temperature),
    apiKey: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<LlmTestResult | null>(null);
  const { dirty, commit } = useDirty(form);

  const input = (): unknown => ({
    provider: form.provider,
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    maxTokens: Number(form.maxTokens),
    temperature: Number(form.temperature),
    ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
  });

  const set = (patch: Partial<typeof form>): void => {
    setForm((current) => ({ ...current, ...patch }));
    setResult(null);
  };

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(llmInputSchema, input());
        if (checked.errors) {
          setErrors(checked.errors);
          return;
        }
        setErrors({});
        llm.mutate(checked.data, {
          onSuccess: () => {
            toast.success('AI model saved');
            set({ apiKey: '' });
            commit({ ...form, apiKey: '' });
            onSaved?.();
          },
        });
      }}
    >
      <Field
        label="Provider"
        hint="Anthropic Messages API or any OpenAI-compatible chat completions endpoint."
      >
        <Select
          value={form.provider}
          onValueChange={(value) => {
            const provider = value as LlmProvider;
            set({
              provider,
              baseUrl: LLM_PROVIDER_DEFAULTS[provider].baseUrl,
              model: LLM_PROVIDER_DEFAULTS[provider].model,
            });
          }}
          options={[
            { value: 'anthropic', label: 'Anthropic (Messages API)' },
            { value: 'openai', label: 'OpenAI-compatible (Chat Completions)' },
          ]}
        />
      </Field>
      <Field label="Endpoint" error={errors['baseUrl']}>
        <Input value={form.baseUrl} onChange={(event) => set({ baseUrl: event.target.value })} />
      </Field>
      <Field label="Model" error={errors['model']}>
        <Input value={form.model} onChange={(event) => set({ model: event.target.value })} />
      </Field>
      <Field
        label="API key"
        error={errors['apiKey']}
        hint={
          initial.hasApiKey
            ? 'A key is stored. Enter a new one to replace it.'
            : 'Stored encrypted.'
        }
      >
        <Input
          type="password"
          value={form.apiKey}
          autoComplete="new-password"
          placeholder={initial.hasApiKey ? '••••••••••••' : ''}
          onChange={(event) => set({ apiKey: event.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Max output tokens" error={errors['maxTokens']}>
          <Input
            type="number"
            value={form.maxTokens}
            onChange={(event) => set({ maxTokens: event.target.value })}
          />
        </Field>
        <Field label="Temperature" error={errors['temperature']}>
          <Input
            type="number"
            step="0.1"
            value={form.temperature}
            onChange={(event) => set({ temperature: event.target.value })}
          />
        </Field>
      </div>
      {result ? (
        <Notice tone={result.ok ? 'ok' : 'error'}>
          {result.message}
          {result.latencyMs !== null ? ` (${result.latencyMs} ms)` : ''}
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={llmTest.isPending}
          disabled={!form.apiKey && !initial.hasApiKey}
          onClick={() => {
            const checked = validate(llmInputSchema.partial(), input());
            if (checked.errors) {
              setErrors(checked.errors);
              return;
            }
            setErrors({});
            llmTest.mutate(checked.data, { onSuccess: setResult });
          }}
        >
          Test
        </Button>
        <Button type="submit" variant="primary" loading={llm.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}
