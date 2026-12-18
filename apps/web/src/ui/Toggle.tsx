import type { ComponentProps, ReactNode } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface ToggleProps extends Omit<
  ComponentProps<typeof Switch>,
  'onChange' | 'onCheckedChange' | 'checked'
> {
  label?: ReactNode;
  checked?: boolean | undefined;
  onChange: (checked: boolean) => void;
}

export function Toggle({ label, onChange, checked, className, ...rest }: ToggleProps) {
  return (
    <label className={cn('inline-flex items-center gap-2.5 text-sm', className)}>
      <Switch {...rest} checked={checked ?? false} onCheckedChange={onChange} />
      {label ? <span>{label}</span> : null}
    </label>
  );
}
