import { useReducedMotion, useTicker } from './motion';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export function Spinner({ label }: { label?: string }) {
  const reduced = useReducedMotion();
  const tick = useTicker(80, !reduced);
  return (
    <span role="status" aria-label={label ?? 'Loading'}>
      <span aria-hidden="true" className="accent">
        {reduced ? '…' : FRAMES[tick % FRAMES.length]}
      </span>
    </span>
  );
}
