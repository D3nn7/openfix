import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useMe, useSetupStatus } from '../api/hooks';
import { ErrorState, Loading } from '../ui';

export function CenterMessage({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="grid min-h-svh place-items-center px-4 py-10">
      <div
        className={`grid w-full animate-rise grid-cols-1 gap-6 ${wide ? 'max-w-xl' : 'max-w-md'}`}
      >
        {children}
      </div>
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const setup = useSetupStatus();
  const me = useMe();
  const location = useLocation();

  if (setup.isError)
    return (
      <CenterMessage>
        <ErrorState error={setup.error} onRetry={() => void setup.refetch()} />
      </CenterMessage>
    );
  if (setup.isPending || me.isPending)
    return (
      <CenterMessage>
        <Loading label="Starting" />
      </CenterMessage>
    );
  if (!setup.data.hasAdmin) return <Navigate to="/setup" replace />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!setup.data.completed)
    return (
      <Navigate
        to={`/setup${location.pathname.startsWith('/settings/github') ? location.search : ''}`}
        replace
      />
    );
  return <>{children}</>;
}
