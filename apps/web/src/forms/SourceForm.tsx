import { type SourceTestResult } from '@openfix/shared';
import { useState } from 'react';
import { useSourceActions } from '../api/hooks';
import { Button, Field, Input, Notice, useToast } from '../ui';

export function SourceForm({ onCreated }: { onCreated?: () => void }) {
  const { create, test } = useSourceActions();
  const toast = useToast();
  const [form, setForm] = useState({ name: 'Coolify', baseUrl: '', token: '' });
  const [result, setResult] = useState<SourceTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const valid = form.name.trim() !== '' && form.baseUrl.trim() !== '' && form.token.trim() !== '';
  const update = (patch: Partial<typeof form>): void => {
    setForm((current) => ({ ...current, ...patch }));
    setResult(null);
    setError(null);
  };

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(
          { type: 'coolify', ...form, enabled: true },
          {
            onSuccess: () => {
              toast.success('Source added, first check queued');
              setForm({ name: 'Coolify', baseUrl: '', token: '' });
              onCreated?.();
            },
            onError: () => setError('Could not add the source. Check the URL and token.'),
          },
        );
      }}
    >
      <Field label="Name">
        <Input
          value={form.name}
          onChange={(event) => update({ name: event.target.value })}
          maxLength={80}
        />
      </Field>
      <Field label="Coolify URL" hint="Base URL of your instance, e.g. https://coolify.example.com">
        <Input
          type="url"
          value={form.baseUrl}
          placeholder="https://coolify.example.com"
          onChange={(event) => update({ baseUrl: event.target.value })}
        />
      </Field>
      <Field
        label="API token"
        hint="Coolify → Keys & Tokens → API tokens. Read access is enough. Stored encrypted."
      >
        <Input
          type="password"
          value={form.token}
          autoComplete="new-password"
          onChange={(event) => update({ token: event.target.value })}
        />
      </Field>
      {result ? <Notice tone={result.ok ? 'ok' : 'error'}>{result.message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={test.isPending}
          disabled={!valid}
          onClick={() =>
            test.mutate(
              { type: 'coolify', baseUrl: form.baseUrl, token: form.token },
              { onSuccess: setResult },
            )
          }
        >
          Test connection
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending} disabled={!valid}>
          Add source
        </Button>
      </div>
    </form>
  );
}
