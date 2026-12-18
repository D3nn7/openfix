import type { ReactNode } from 'react';
import {
  Dialog as ShadDialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** For content that needs room, such as a diff. */
  wide?: boolean;
}

export function Dialog({ title, onClose, children, wide }: DialogProps) {
  return (
    <ShadDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className={cn(
          'max-h-[90vh] overflow-y-auto sm:max-w-lg [&>*]:min-w-0',
          wide && 'sm:max-w-4xl',
        )}
      >
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold tracking-tight">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </ShadDialog>
  );
}
