import type { Source } from '@openfix/shared';
import { useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSourceActions, useSources } from '../../api/hooks';
import { SourceForm } from '../../forms/SourceForm';
import { relativeTime } from '../../lib/format';
import {
  Button,
  ConfirmButton,
  Dialog,
  Panel,
  QueryBoundary,
  StatusDot,
  Toggle,
  useToast,
  type DotTone,
} from '../../ui';

const CHECK_TONE: Record<string, DotTone> = { ok: 'ok', partial: 'warn', error: 'error' };

function SourceRow({ source }: { source: Source }) {
  const { update, remove, check } = useSourceActions();
  const toast = useToast();
  return (
    <TableRow>
      <TableCell className="pl-5 whitespace-normal">
        <span className="inline-flex items-center gap-2 font-medium">
          <StatusDot
            tone={source.lastCheckStatus ? (CHECK_TONE[source.lastCheckStatus] ?? 'idle') : 'idle'}
            label={source.lastCheckStatus ?? 'not checked yet'}
          />
          {source.name}
        </span>
        <div className="pl-4 text-xs text-muted-foreground">
          {source.type} · {source.baseUrl}
        </div>
        {source.lastError ? (
          <div className="pl-4 text-xs text-destructive">{source.lastError}</div>
        ) : null}
      </TableCell>
      <TableCell className="text-muted-foreground">{relativeTime(source.lastCheckAt)}</TableCell>
      <TableCell>
        <Toggle
          aria-label={`Enable ${source.name}`}
          checked={source.enabled}
          onChange={(enabled) => update.mutate({ id: source.id, patch: { enabled } })}
        />
      </TableCell>
      <TableCell className="pr-5 text-right">
        <span className="inline-flex gap-2">
          <Button
            small
            loading={check.isPending}
            onClick={() =>
              check.mutate(source.id, { onSuccess: () => toast.success('Check queued') })
            }
          >
            Check now
          </Button>
          <ConfirmButton
            small
            loading={remove.isPending}
            title={`Remove ${source.name}?`}
            description="Its applications and findings are removed with it."
            confirmLabel="Remove"
            onConfirm={() => remove.mutate(source.id)}
          >
            Remove
          </ConfirmButton>
        </span>
      </TableCell>
    </TableRow>
  );
}

export function SourcesTab() {
  const sources = useSources();
  const [adding, setAdding] = useState(false);
  const empty = !sources.isPending && (sources.data ?? []).length === 0;
  return (
    <>
      <Panel
        title="Sources"
        description="Where OpenFix looks for problems."
        flush={!empty}
        actions={
          empty ? null : (
            <Button small variant="primary" onClick={() => setAdding(true)}>
              Add Coolify
            </Button>
          )
        }
      >
        <QueryBoundary query={sources}>
          {empty ? (
            <SourceForm />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Source</TableHead>
                  <TableHead>Last check</TableHead>
                  <TableHead>Enabled</TableHead>
                  <TableHead className="pr-5" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(sources.data ?? []).map((source) => (
                  <SourceRow key={source.id} source={source} />
                ))}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
      {adding ? (
        <Dialog title="Add Coolify" onClose={() => setAdding(false)}>
          <SourceForm onCreated={() => setAdding(false)} />
        </Dialog>
      ) : null}
    </>
  );
}
