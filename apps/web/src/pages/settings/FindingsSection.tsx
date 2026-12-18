import { findingsSettingsSchema, type FindingsSettings } from '@openfix/shared';
import { useState } from 'react';
import { useFindingsSettings, useSettingsActions } from '../../api/hooks';
import { useDirty } from '../../lib/useDirty';
import { Button, Panel, QueryBoundary, Toggle, useToast } from '../../ui';

function FindingsForm({ initial }: { initial: FindingsSettings }) {
  const { findings } = useSettingsActions();
  const toast = useToast();
  const [separateNoFix, setSeparateNoFix] = useState(initial.separateNoFix);
  const { dirty, commit } = useDirty({ separateNoFix });

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        findings.mutate(findingsSettingsSchema.parse({ separateNoFix }), {
          onSuccess: () => {
            commit();
            toast.success('Finding settings saved');
          },
        });
      }}
    >
      <Toggle
        checked={separateNoFix}
        onChange={setSeparateNoFix}
        label="List them separately and do not count them as needed"
      />
      {separateNoFix ? (
        <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
          <li>They get their own section on the Findings page.</li>
          <li>The sidebar, the overview and the application list do not count them.</li>
          <li>Nobody is notified until a fix is available.</li>
          <li>Automatic fixes and “Fix all” skip them.</li>
          <li>Once the source reports a fix, they move to the needed list.</li>
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          They are listed and counted like any other finding.
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" loading={findings.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function FindingsSection() {
  const settings = useFindingsSettings();
  return (
    <Panel
      title="Findings without an upstream fix"
      description="Vulnerabilities whose package has no patched release yet. On by default."
    >
      <QueryBoundary query={settings}>
        {settings.data ? <FindingsForm initial={settings.data} /> : null}
      </QueryBoundary>
    </Panel>
  );
}
