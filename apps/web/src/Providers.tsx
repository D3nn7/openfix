import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorMessage, onUnauthorized } from './api/client';
import { keys } from './api/hooks';
import { ToastProvider, useToast } from './ui';

function QueryProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (count, error) =>
              !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
              count < 2,
            refetchOnWindowFocus: true,
            staleTime: 5_000,
          },
        },
        mutationCache: new MutationCache({
          onError: (error, _variables, _context, mutation) => {
            if (mutation.options.onError) return;
            toastRef.current.error(errorMessage(error));
          },
        }),
        queryCache: new QueryCache(),
      }),
  );

  useEffect(() => {
    onUnauthorized(() => client.setQueryData(keys.me, null));
    return () => onUnauthorized(null);
  }, [client]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <QueryProvider>{children}</QueryProvider>
    </ToastProvider>
  );
}
