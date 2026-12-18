import type { ComponentProps } from 'react';
import { Button as ShadButton } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Spinner } from './Spinner';

interface ButtonProps extends Omit<ComponentProps<typeof ShadButton>, 'variant' | 'size'> {
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  small?: boolean;
  loading?: boolean;
}

export function Button({
  variant = 'default',
  small,
  loading,
  disabled,
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  const shadVariant = variant === 'primary' ? 'default' : variant === 'ghost' ? 'ghost' : 'outline';
  return (
    <ShadButton
      {...rest}
      type={type}
      variant={shadVariant}
      size={small ? 'sm' : 'default'}
      disabled={disabled || loading}
      className={cn(
        'active:translate-y-px',
        variant === 'danger' &&
          'border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/40',
        className,
      )}
    >
      {loading ? <Spinner label="Working" className="text-current" /> : null}
      {children}
    </ShadButton>
  );
}
