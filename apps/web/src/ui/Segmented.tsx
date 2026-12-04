import type { ReactNode } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

interface SegmentedItem<T extends string> {
  id: T;
  label: ReactNode;
}

interface SegmentedProps<T extends string> {
  items: SegmentedItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}

/** A switch between a few views of the same content. Unlike a bare toggle group it never ends up empty. */
export function Segmented<T extends string>({ items, value, onChange, label }: SegmentedProps<T>) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const match = items.find((item) => item.id === next);
        if (match) onChange(match.id);
      }}
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.id} value={item.id} className="data-[state=on]:bg-accent">
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
