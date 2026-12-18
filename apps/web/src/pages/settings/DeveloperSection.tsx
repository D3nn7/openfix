import type { DeveloperSettings } from '@openfix/shared';
import { useState } from 'react';
import { useDeveloper, useDownload, useSettingsActions } from '../../api/hooks';
import { Button, Field, Notice, Panel, QueryBoundary, Select, Toggle, useToast } from '../../ui';

const RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

const LIMITS = [
  { value: '25', label: '25' },
  { value: '50', label: '50' },
  { value: '100', label: '100' },
  { value: '200', label: '200' },
];

function ModePanel({ settings }: { settings: DeveloperSettings }) {
  const { developer } = useSettingsActions();
  const toast = useToast();
  return (
    <Panel
      title="Developer mode"
      description="Keep what the agents were given and what they did, so you can read it and improve prompts, skills and code."
    >
      <div className="grid gap-4">
        <Toggle
          checked={settings.enabled}
          disabled={settings.forcedByEnv || developer.isPending}
          onChange={(enabled) =>
            void developer
              .mutateAsync({ enabled })
              .then(() => toast.success(enabled ? 'Developer mode on' : 'Developer mode off'))
          }
          label="Developer mode"
        />
        {settings.forcedByEnv ? (
          <Notice tone="info">
            Turned on by OPENFIX_DEVELOPER_MODE. Remove the variable on the API and the worker to
            turn it off here.
          </Notice>
        ) : null}
        <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
          <li>
            Runs and analyses that start while it is on keep their system prompts, model settings,
            step limits and skills.
          </li>
          <li>Analyses also keep the full agent transcript.</li>
          <li>Run and analysis pages get an Export button (Markdown report or JSON).</li>
          <li>Every export lists problems it found, such as tool errors or hit step limits.</li>
        </ul>
        <Notice tone="warn">
          Exports contain repository excerpts, prompts and command output. Credentials and tokens
          are masked on a best-effort basis. Read an export before you share it.
        </Notice>
      </div>
    </Panel>
  );
}

function ExportPanel() {
  const download = useDownload();
  const toast = useToast();
  const [days, setDays] = useState('30');
  const [limit, setLimit] = useState('50');
  const [events, setEvents] = useState(true);

  const start = (): void => {
    const query = new URLSearchParams({ days, limit, events: String(events) });
    void download
      .mutateAsync(`/api/developer/export?${query.toString()}`)
      .then(() => toast.success('Export downloaded'));
  };

  return (
    <Panel
      title="Export"
      description="Runs and analyses from a time range in one JSON file, with diagnostics, to work through with another model or script."
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Time range">
            <Select value={days} onValueChange={setDays} options={RANGES} aria-label="Time range" />
          </Field>
          <Field label="Most recent runs and analyses">
            <Select
              value={limit}
              onValueChange={setLimit}
              options={LIMITS}
              aria-label="Maximum entries"
            />
          </Field>
        </div>
        <Toggle checked={events} onChange={setEvents} label="Include transcripts and tool output" />
        {events ? null : (
          <p className="text-sm text-muted-foreground">
            Summary only: prompts, settings and diagnostics, without the step-by-step transcript.
          </p>
        )}
        <div>
          <Button variant="primary" loading={download.isPending} onClick={start}>
            Download JSON
          </Button>
        </div>
      </div>
    </Panel>
  );
}

export function DeveloperSection() {
  const settings = useDeveloper();
  return (
    <QueryBoundary query={settings}>
      {settings.data ? (
        <>
          <ModePanel settings={settings.data} />
          {settings.data.enabled ? <ExportPanel /> : null}
        </>
      ) : null}
    </QueryBoundary>
  );
}
