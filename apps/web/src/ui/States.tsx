import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ApiError } from '../api/client';
import { Button } from './Button';
import { Spinner } from './Spinner';

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex animate-rise items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
      <Spinner label={label} /> {label}…
    </div>
  );
}

const EMPTY_ART = ['╭─────────╮', '│  > ', '╰─────────╯'] as const;

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex animate-rise flex-col items-center gap-3 px-4 py-10 text-center">
      <pre aria-hidden="true" className="font-mono text-xs leading-tight text-muted-foreground/60">
        {EMPTY_ART[0]}
        {'\n'}
        {'│  > '}
        <span className="inline-block h-[0.9em] w-[0.5ch] translate-y-[0.1em] animate-caret bg-brand" />
        {'     │'}
        {'\n'}
        {EMPTY_ART[2]}
      </pre>
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong';
  return (
    <Alert variant="destructive" className="items-center">
      <CircleAlert />
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-destructive">
        <span>{message}</span>
        {onRetry ? (
          <Button small onClick={onRetry}>
            Retry
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

const NOTICE_ICON = {
  info: { Icon: Info, className: 'text-info' },
  ok: { Icon: CircleCheck, className: 'text-success' },
  warn: { Icon: TriangleAlert, className: 'text-warning' },
  error: { Icon: CircleAlert, className: 'text-destructive' },
} as const;

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'ok' | 'warn' | 'error';
  children: ReactNode;
}) {
  const { Icon, className } = NOTICE_ICON[tone];
  return (
    <Alert role={tone === 'error' ? 'alert' : 'status'} className="items-center">
      <Icon className={className} />
      <AlertDescription className="text-foreground">{children}</AlertDescription>
    </Alert>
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
