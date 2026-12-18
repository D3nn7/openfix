import {
  SEVERITIES,
  autofixSchema,
  fixSchema,
  type AutofixSettings,
  type FixSettings,
  type Severity,
} from '@openfix/shared';
import { useState } from 'react';
import { useAutofix, useFixSettings, useSettingsActions } from '../../api/hooks';
import { useDirty } from '../../lib/useDirty';
import { validate } from '../../lib/validate';
import {
  Panel,
  Button,
  Field,
  Input,
  Notice,
  QueryBoundary,
  Select,
  Toggle,
  useToast,
} from '../../ui';
import { HardenedImagesPanel } from './HardenedImagesPanel';

function AutofixForm({ initial }: { initial: AutofixSettings }) {
  const { autofix } = useSettingsActions();
  const toast = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [minSeverity, setMinSeverity] = useState<Severity>(initial.minSeverity);
  const [concurrent, setConcurrent] = useState(String(initial.maxConcurrentRuns));
  const [perDay, setPerDay] = useState(String(initial.maxRunsPerDay));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { dirty, commit } = useDirty({ enabled, minSeverity, concurrent, perDay });

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(autofixSchema, {
          enabled,
          minSeverity,
          maxConcurrentRuns: Number(concurrent),
          maxRunsPerDay: Number(perDay),
        });
        if (checked.errors) return setErrors(checked.errors);
        setErrors({});
        autofix.mutate(checked.data, {
          onSuccess: () => {
            commit();
            toast.success('Auto-fix settings saved');
          },
        });
      }}
    >
      <Toggle
        checked={enabled}
        onChange={setEnabled}
        label="Start fix runs automatically for new findings"
      />
      {enabled ? (
        <Notice tone="warn">
          OpenFix will start sandbox runs on its own and spend LLM tokens. Pull requests are still
          never merged automatically.
        </Notice>
      ) : (
        <p className="text-sm text-muted-foreground">
          Off by default. You start fixes manually from the findings.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Minimum severity" error={errors['minSeverity']}>
          <Select
            value={minSeverity}
            onValueChange={(value) => setMinSeverity(value as Severity)}
            options={[...SEVERITIES].reverse().map((entry) => ({ value: entry, label: entry }))}
          />
        </Field>
        <Field label="Parallel runs" error={errors['maxConcurrentRuns']}>
          <Input
            type="number"
            min={1}
            max={5}
            value={concurrent}
            onChange={(event) => setConcurrent(event.target.value)}
          />
        </Field>
        <Field label="Runs per day" error={errors['maxRunsPerDay']}>
          <Input
            type="number"
            min={1}
            max={100}
            value={perDay}
            onChange={(event) => setPerDay(event.target.value)}
          />
        </Field>
      </div>
      <div>
        <Button type="submit" variant="primary" loading={autofix.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

function FixForm({ initial }: { initial: FixSettings }) {
  const { fix } = useSettingsActions();
  const toast = useToast();
  const [createPr, setCreatePr] = useState(initial.createPr);
  const [dockerTesting, setDockerTesting] = useState(initial.dockerTesting);
  const [text, setText] = useState({
    branchPrefix: initial.branchPrefix,
    sandboxTtlMinutes: String(initial.sandboxTtlMinutes),
    maxSteps: String(initial.maxSteps),
    commandTimeoutSeconds: String(initial.commandTimeoutSeconds),
    sandboxMemoryMb: String(initial.sandboxMemoryMb),
    sandboxCpus: String(initial.sandboxCpus),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { dirty, commit } = useDirty({ createPr, dockerTesting, text });
  const set = (key: keyof typeof text) => (event: { target: { value: string } }) =>
    setText((current) => ({ ...current, [key]: event.target.value }));

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(fixSchema, {
          createPr,
          dockerTesting,
          branchPrefix: text.branchPrefix,
          sandboxTtlMinutes: Number(text.sandboxTtlMinutes),
          maxSteps: Number(text.maxSteps),
          commandTimeoutSeconds: Number(text.commandTimeoutSeconds),
          sandboxMemoryMb: Number(text.sandboxMemoryMb),
          sandboxCpus: Number(text.sandboxCpus),
        });
        if (checked.errors) return setErrors(checked.errors);
        setErrors({});
        fix.mutate(checked.data, {
          onSuccess: () => {
            commit();
            toast.success('Fix settings saved');
          },
        });
      }}
    >
      <Toggle
        checked={createPr}
        onChange={setCreatePr}
        label="Create the pull request automatically"
      />
      {createPr ? null : (
        <p className="text-sm text-muted-foreground">
          Finished runs wait for your approval before anything is pushed.
        </p>
      )}
      <Toggle
        checked={dockerTesting}
        onChange={setDockerTesting}
        label="Test container images with Docker"
      />
      <p className="text-sm text-muted-foreground">
        The worker builds and starts the image on an isolated network with fixed limits, no mounts
        and no secrets. Needs the Docker proxy to allow builds (BUILD=1, set in the compose files).
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Branch prefix" error={errors['branchPrefix']}>
          <Input value={text.branchPrefix} onChange={set('branchPrefix')} />
        </Field>
        <Field
          label="Sandbox lifetime after a run (min)"
          error={errors['sandboxTtlMinutes']}
          hint="Keeps the sandbox open for chat and review."
        >
          <Input type="number" value={text.sandboxTtlMinutes} onChange={set('sandboxTtlMinutes')} />
        </Field>
        <Field label="Max agent steps" error={errors['maxSteps']}>
          <Input type="number" value={text.maxSteps} onChange={set('maxSteps')} />
        </Field>
        <Field label="Command timeout (s)" error={errors['commandTimeoutSeconds']}>
          <Input
            type="number"
            value={text.commandTimeoutSeconds}
            onChange={set('commandTimeoutSeconds')}
          />
        </Field>
        <Field label="Sandbox memory (MB)" error={errors['sandboxMemoryMb']}>
          <Input type="number" value={text.sandboxMemoryMb} onChange={set('sandboxMemoryMb')} />
        </Field>
        <Field label="Sandbox CPUs" error={errors['sandboxCpus']}>
          <Input type="number" step="0.5" value={text.sandboxCpus} onChange={set('sandboxCpus')} />
        </Field>
      </div>
      <div>
        <Button type="submit" variant="primary" loading={fix.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function AutofixTab() {
  const autofix = useAutofix();
  const fix = useFixSettings();
  return (
    <>
      <Panel
        title="Automatic fixes"
        description="Let OpenFix start fix runs on its own. Off by default."
      >
        <QueryBoundary query={autofix}>
          {autofix.data ? <AutofixForm initial={autofix.data} /> : null}
        </QueryBoundary>
      </Panel>
      <Panel title="Fix runs" description="How runs are set up and how long sandboxes stay.">
        <QueryBoundary query={fix}>
          {fix.data ? <FixForm initial={fix.data} /> : null}
        </QueryBoundary>
      </Panel>
      <HardenedImagesPanel />
    </>
  );
}
