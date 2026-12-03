import type { ButtonHTMLAttributes } from 'react';
import { Spinner } from './Spinner';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger';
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
  const classes = ['btn', variant !== 'default' ? variant : '', small ? 'small' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <button {...rest} type={type} className={classes} disabled={disabled || loading}>
      <span className="btn-label">
        {loading ? <Spinner label="Working" /> : null}
        {loading ? ' ' : null}
        {children}
      </span>
    </button>
  );
}
