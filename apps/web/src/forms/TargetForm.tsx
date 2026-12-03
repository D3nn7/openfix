import {
  NOTIFICATION_EVENTS,
  DEFAULT_ENABLED_EVENTS,
  type DeliveryResult,
  type NotificationEvent,
  type NotificationTarget,
} from '@openfix/shared';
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
  const { create, update, testUrls } = useTargetActions();
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? '');
  const [urlText, setUrlText] = useState('');
  const [events, setEvents] = useState<NotificationEvent[]>(
    initial?.events ?? DEFAULT_ENABLED_EVENTS,
  );
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const urls = parseUrls(urlText);
  const needsUrls = !initial;
  const valid = name.trim() !== '' && (!needsUrls || urls.length > 0) && events.length > 0;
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
          patch: { name: name.trim(), events, ...(urls.length > 0 ? { urls } : {}) },
        },
        callbacks,
      );
    } else {
      create.mutate({ name: name.trim(), urls, events, enabled: true }, callbacks);
    }
  };

  return (
    <form
      className="stack-sm"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field label="Name">
        <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field
        label="Apprise URLs"
        hint={
          initial
            ? 'Leave empty to keep the stored URLs. One per line.'
            : 'One per line, e.g. discord://webhook_id/token or mailto://user:pass@gmail.com. Stored encrypted.'
        }
      >
        <Textarea
          value={urlText}
          rows={3}
          placeholder={initial ? initial.urlPreviews.join('\n') : 'discord://webhook_id/token'}
          onChange={(event) => {
            setUrlText(event.target.value);
            setResult(null);
          }}
        />
      </Field>
      <fieldset className="stack-sm" style={{ border: 'none', margin: 0, padding: 0 }}>
        <legend className="dim" style={{ padding: 0 }}>
          Events
        </legend>
        {NOTIFICATION_EVENTS.map((entry) => (
          <div key={entry.id}>
            <Toggle
              checked={events.includes(entry.id)}
              onChange={(on) => toggleEvent(entry.id, on)}
              label={
                <>
                  {entry.label} <span className="faint">– {entry.description}</span>
                </>
              }
            />
          </div>
        ))}
      </fieldset>
      {result ? <Notice tone={result.ok ? 'ok' : 'error'}>{result.message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="row">
        <Button
          loading={testUrls.isPending}
          disabled={urls.length === 0}
          onClick={() => testUrls.mutate(urls, { onSuccess: setResult })}
        >
          Send test
        </Button>
        <Button type="submit" variant="primary" loading={pending} disabled={!valid}>
          {initial ? 'Save' : 'Add target'}
        </Button>
        {onCancel ? <Button onClick={onCancel}>Cancel</Button> : null}
      </div>
    </form>
  );
}
