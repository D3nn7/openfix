import {
  NOTIFICATION_EVENTS,
  DEFAULT_ENABLED_EVENTS,
  type DeliveryResult,
  type NotificationEvent,
  type NotificationTarget,
} from '@openfix/shared';
import { RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { useTargetActions } from '../api/hooks';
import { Button, Field, Input, Notice, Textarea, Toggle, useToast } from '../ui';

interface TargetFormProps {
  initial?: NotificationTarget;
  onDone: () => void;
  onCancel?: () => void;
}

function parseUrls(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function TargetForm({ initial, onDone, onCancel }: TargetFormProps) {
  const { create, update, testUrls, test } = useTargetActions();
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? '');
  const [urlText, setUrlText] = useState('');
  const [events, setEvents] = useState<NotificationEvent[]>(
    initial?.events ?? DEFAULT_ENABLED_EVENTS,
  );
  const [removed, setRemoved] = useState<number[]>([]);
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const urls = parseUrls(urlText);
  const kept = (initial?.urlPreviews.length ?? 0) - removed.length;
  const valid = name.trim() !== '' && kept + urls.length > 0 && events.length > 0;
  const toggleRemoved = (index: number): void =>
    setRemoved((current) =>
      current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index],
    );
  const pending = create.isPending || update.isPending;

  const toggleEvent = (id: NotificationEvent, on: boolean): void =>
    setEvents((current) => (on ? [...current, id] : current.filter((entry) => entry !== id)));

  const submit = (): void => {
    setError(null);
    const callbacks = {
      onSuccess: () => {
        toast.success(initial ? 'Target updated' : 'Target added');
        onDone();
      },
      onError: (failure: unknown) =>
        setError(failure instanceof Error ? failure.message : 'Could not save the target'),
    };
    if (initial) {
      update.mutate(
        {
          id: initial.id,
          patch: {
            name: name.trim(),
            events,
            ...(urls.length > 0 ? { addUrls: urls } : {}),
            ...(removed.length > 0 ? { removeUrlIndexes: removed } : {}),
          },
        },
        callbacks,
      );
    } else {
      create.mutate({ name: name.trim(), urls, events, enabled: true }, callbacks);
    }
  };

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field label="Name">
        <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
      </Field>
      {initial ? (
        <div className="grid grid-cols-1 gap-2">
          <span className="text-sm font-medium">Stored URLs</span>
          <ul className="grid gap-1.5">
            {initial.urlPreviews.map((preview, index) => {
              const gone = removed.includes(index);
              return (
                <li
                  key={index}
                  className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-1.5"
                >
                  <code
                    className={`min-w-0 truncate font-mono text-xs ${gone ? 'text-muted-foreground line-through' : ''}`}
                  >
                    {preview}
                  </code>
                  <Button
                    small
                    variant="ghost"
                    aria-label={gone ? `Keep URL ${index + 1}` : `Remove URL ${index + 1}`}
                    onClick={() => toggleRemoved(index)}
                  >
                    {gone ? <RotateCcw className="size-3.5" /> : <X className="size-3.5" />}
                    {gone ? 'Undo' : 'Remove'}
                  </Button>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">
            Stored URLs contain tokens, so they are never shown again. Remove one and add a new one
            to change it.
          </p>
        </div>
      ) : null}
      <Field
        label={initial ? 'Add Apprise URLs' : 'Apprise URLs'}
        hint="One per line, e.g. discord://webhook_id/token or mailto://user:pass@gmail.com. Stored encrypted."
      >
        <Textarea
          value={urlText}
          rows={3}
          placeholder="discord://webhook_id/token"
          onChange={(event) => {
            setUrlText(event.target.value);
            setResult(null);
          }}
        />
      </Field>
      <fieldset className="grid grid-cols-1 gap-3">
        <legend className="mb-1 text-sm font-medium">Events</legend>
        {NOTIFICATION_EVENTS.map((entry) => (
          <div key={entry.id}>
            <Toggle
              checked={events.includes(entry.id)}
              onChange={(on) => toggleEvent(entry.id, on)}
              label={
                <>
                  {entry.label} <span className="text-muted-foreground">– {entry.description}</span>
                </>
              }
            />
          </div>
        ))}
      </fieldset>
      {result ? <Notice tone={result.ok ? 'ok' : 'error'}>{result.message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={testUrls.isPending || test.isPending}
          disabled={urls.length === 0 && !initial}
          onClick={() =>
            urls.length > 0 || !initial
              ? testUrls.mutate(urls, { onSuccess: setResult })
              : test.mutate(initial.id, { onSuccess: setResult })
          }
        >
          {urls.length === 0 && initial ? 'Test stored URLs' : 'Send test'}
        </Button>
        <Button type="submit" variant="primary" loading={pending} disabled={!valid}>
          {initial ? 'Save' : 'Add target'}
        </Button>
        {onCancel ? <Button onClick={onCancel}>Cancel</Button> : null}
      </div>
    </form>
  );
}
