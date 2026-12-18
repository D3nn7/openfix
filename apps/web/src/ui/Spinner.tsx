import { cn } from '@/lib/utils';
import { useReducedMotion, useTicker } from './motion';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export function Spinner({ label, className }: { label?: string; className?: string }) {
  const reduced = useReducedMotion();
  const tick = useTicker(80, !reduced);
  return (
    <span
      role="status"
      aria-label={label ?? 'Loading'}
      className={cn('inline-block w-[1ch] text-center font-mono text-brand', className)}
    >
      <span aria-hidden="true">{reduced ? '…' : FRAMES[tick % FRAMES.length]}</span>
    </span>
  );
}
