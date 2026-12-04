import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

interface WaitingSectionProps {
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

/** Vulnerabilities without an upstream fix: listed apart, not counted, nothing to do yet. */
export function WaitingSection({ count, open, onOpenChange, children }: WaitingSectionProps) {
  return (
    <section aria-label="Waiting for an upstream fix" className="grid gap-3">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-90',
              )}
            />
            <h2 className="text-sm font-medium">Waiting for an upstream fix</h2>
            <Badge variant="secondary" className="tabular-nums">
              {count}
            </Badge>
            <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">
              Not counted as needed. They move to the list above once a fix exists.
            </span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">{children}</CollapsibleContent>
      </Collapsible>
    </section>
  );
}
