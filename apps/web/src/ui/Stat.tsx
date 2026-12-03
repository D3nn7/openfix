import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';

export function Stat({ value, label }: { value: ReactNode; label: ReactNode }) {
  return (
    <Card className="animate-rise gap-1 px-5 py-4 shadow-xs">
      <span className="font-serif text-4xl leading-none font-medium tabular-nums">{value}</span>
      <span className="text-sm text-muted-foreground">{label}</span>
    </Card>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{children}</div>;
}
