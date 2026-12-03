import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';

export function Stat({
  value,
  label,
  icon: Icon,
}: {
  value: ReactNode;
  label: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <Card className="gap-2 px-5 py-4 shadow-none">
      <div className="flex items-center justify-between gap-3">
        <span className="text-3xl leading-none font-semibold tracking-tight tabular-nums">
          {value}
        </span>
        {Icon ? <Icon className="size-4 text-muted-foreground" aria-hidden="true" /> : null}
      </div>
      <span className="text-sm text-muted-foreground">{label}</span>
    </Card>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{children}</div>;
}
