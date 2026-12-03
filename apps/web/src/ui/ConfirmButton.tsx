import { useEffect, useState, type ComponentProps } from 'react';
import { Button } from './Button';

interface ConfirmButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick'> {
  confirmLabel?: string;
  onConfirm: () => void;
}

export function ConfirmButton({
  confirmLabel = 'Really?',
  onConfirm,
  children,
  variant = 'danger',
  ...rest
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <Button
      {...rest}
      variant={variant}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {armed ? confirmLabel : children}
    </Button>
  );
}
