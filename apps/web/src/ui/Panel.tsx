import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface PanelProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  tone?: 'default' | 'accent' | 'error';
  children: ReactNode;
  className?: string;
  flush?: boolean;
}

export function Panel({
  title,
  description,
  actions,
  tone = 'default',
  children,
  className,
  flush,
}: PanelProps) {
  return (
    <Card
      className={cn(
        'animate-rise gap-0 overflow-hidden py-0 shadow-xs',
        tone === 'accent' && 'border-brand/40',
        tone === 'error' && 'border-destructive/40',
        className,
      )}
    >
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-5 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm leading-6 font-medium">{title}</h2>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      <CardContent className={flush ? 'p-0' : 'px-5 py-4'}>{children}</CardContent>
    </Card>
  );
}
