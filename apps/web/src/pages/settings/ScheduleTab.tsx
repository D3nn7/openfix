import { scheduleSchema, type ScheduleSettings } from '@openfix/shared';
import { useState } from 'react';
import { useSchedule, useSettingsActions } from '../../api/hooks';
import { useDirty } from '../../lib/useDirty';
import { validate } from '../../lib/validate';
import { Panel, Button, Field, Input, QueryBoundary, useToast } from '../../ui';

function humanMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return `${minutes / 1440} d`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${(minutes / 60).toFixed(1)} h`;
}

function ScheduleForm({ initial }: { initial: ScheduleSettings }) {
  const { schedule } = useSettingsActions();
  const toast = useToast();
  const [health, setHealth] = useState(String(initial.healthIntervalMinutes));
  const [security, setSecurity] = useState(String(initial.securityIntervalMinutes));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { dirty, commit } = useDirty({ health, security });

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(scheduleSchema, {
          healthIntervalMinutes: Number(health),
          securityIntervalMinutes: Number(security),
        });
        if (checked.errors) return setErrors(checked.errors);
        setErrors({});
        schedule.mutate(checked.data, {
          onSuccess: () => {
            commit();
            toast.success('Schedule saved');
          },
        });
      }}
    >
      <Field
        label="Health check interval (minutes)"
        hint={`Deployments and resource status. Now: every ${humanMinutes(Number(health))}.`}
        error={errors['healthIntervalMinutes']}
      >
        <Input
          type="number"
          min={1}
          value={health}
          onChange={(event) => setHealth(event.target.value)}
        />
      </Field>
      <Field
        label="Security check interval (minutes)"
        hint={`Vulnerabilities. Now: every ${humanMinutes(Number(security))}. Minimum 15.`}
        error={errors['securityIntervalMinutes']}
      >
        <Input
          type="number"
          min={15}
          value={security}
          onChange={(event) => setSecurity(event.target.value)}
        />
      </Field>
      <div>
        <Button type="submit" variant="primary" loading={schedule.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function ScheduleTab() {
  const query = useSchedule();
  return (
    <Panel title="Check schedule" description="How often OpenFix looks for problems.">
      <QueryBoundary query={query}>
        {query.data ? <ScheduleForm initial={query.data} /> : null}
      </QueryBoundary>
    </Panel>
  );
}
