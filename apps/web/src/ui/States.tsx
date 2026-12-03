import type { ReactNode } from 'react';
import { ApiError } from '../api/client';
import { Button } from './Button';
import { Spinner } from './Spinner';

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="empty-state">
      <Spinner label={label} /> {label}…
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong';
  return (
    <div className="error-state" role="alert">
      ✗ {message}{' '}
      {onRetry ? (
        <Button small onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'ok' | 'warn' | 'error';
  children: ReactNode;
}) {
  const glyph = { info: 'ℹ', ok: '✓', warn: '!', error: '✗' }[tone];
  return (
    <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span aria-hidden="true">{glyph}</span>
      <span>{children}</span>
    </div>
  );
}

export function QueryBoundary({
  query,
  children,
  loadingLabel,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: ReactNode;
  loadingLabel?: string;
}) {
  if (query.isPending) return <Loading {...(loadingLabel ? { label: loadingLabel } : {})} />;
  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  return <>{children}</>;
}
