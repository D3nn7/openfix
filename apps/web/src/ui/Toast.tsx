import { useMemo, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastApi {
  success: (text: string, action?: ToastAction) => void;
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
      success: (text, action) =>
        void toast.success(
          text,
          action ? { action: { label: action.label, onClick: action.onClick } } : {},
        ),
      error: (text) => void toast.error(text, { duration: 8000 }),
    }),
    [],
  );
}
