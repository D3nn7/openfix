import type { InputHTMLAttributes, ReactNode } from 'react';

interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label?: ReactNode;
  onChange: (checked: boolean) => void;
}

export function Toggle({ label, onChange, checked, className, ...rest }: ToggleProps) {
  return (
    <label className={['toggle', className].filter(Boolean).join(' ')}>
      <input
        {...rest}
        type="checkbox"
        checked={checked ?? false}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="mark" aria-hidden="true">
        [<b>{checked ? 'x' : ' '}</b>]
      </span>
      {label ? <span>{label}</span> : null}
    </label>
  );
}
