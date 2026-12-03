import type { Source } from '@openfix/shared';
import { useSourceActions, useSources } from '../../api/hooks';
import { SourceForm } from '../../forms/SourceForm';
import { relativeTime } from '../../lib/format';
import {
  Box,
  Button,
  ConfirmButton,
  EmptyState,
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
    <tr>
      <td>
        <StatusDot
          tone={source.lastCheckStatus ? (CHECK_TONE[source.lastCheckStatus] ?? 'idle') : 'idle'}
          label={source.lastCheckStatus ?? 'not checked yet'}
        />
        {source.name}
        <div className="cell-sub">
          {source.type} · {source.baseUrl}
        </div>
        {source.lastError ? <div className="cell-sub error">{source.lastError}</div> : null}
      </td>
      <td className="faint nowrap">{relativeTime(source.lastCheckAt)}</td>
      <td>
        <Toggle
          aria-label={`Enable ${source.name}`}
          checked={source.enabled}
          onChange={(enabled) => update.mutate({ id: source.id, patch: { enabled } })}
        />
      </td>
      <td className="nowrap">
        <Button
          small
          loading={check.isPending}
          onClick={() =>
            check.mutate(source.id, { onSuccess: () => toast.success('Check queued') })
          }
        >
          Check now
        </Button>{' '}
        <ConfirmButton small loading={remove.isPending} onConfirm={() => remove.mutate(source.id)}>
          Remove
        </ConfirmButton>
      </td>
    </tr>
  );
}

export function SourcesTab() {
  const sources = useSources();
  return (
    <>
      <Box title="Sources">
        <QueryBoundary query={sources}>
          {(sources.data ?? []).length === 0 ? (
            <EmptyState>No source connected. Add Coolify below.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Last check</th>
                    <th>Enabled</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(sources.data ?? []).map((source) => (
                    <SourceRow key={source.id} source={source} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
      <Box title="Add Coolify">
        <SourceForm />
      </Box>
    </>
  );
}
