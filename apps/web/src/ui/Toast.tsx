import { useMemo, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';

interface ToastApi {
  success: (text: string) => void;
  error: (text: string) => void;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster position="bottom-right" closeButton />
    </>
  );
}

export function useToast(): ToastApi {
  return useMemo<ToastApi>(
    () => ({
      success: (text) => void toast.success(text),
      error: (text) => void toast.error(text, { duration: 8000 }),
    }),
    [],
  );
}
