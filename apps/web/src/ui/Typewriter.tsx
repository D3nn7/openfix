import { useEffect, useState } from 'react';
import { useReducedMotion } from './motion';

export function Typewriter({
  text,
  speedMs = 45,
  cursor = true,
}: {
  text: string;
  speedMs?: number;
  cursor?: boolean;
}) {
  const reduced = useReducedMotion();
  const [length, setLength] = useState(reduced ? text.length : 0);

  useEffect(() => {
    if (reduced) {
      setLength(text.length);
      return;
    }
    setLength(0);
    const timer = setInterval(() => {
      setLength((current) => {
        if (current >= text.length) {
          clearInterval(timer);
          return current;
        }
        return current + 1;
      });
    }, speedMs);
    return () => clearInterval(timer);
  }, [text, speedMs, reduced]);

  return (
    <span aria-label={text}>
      <span aria-hidden="true">{text.slice(0, length)}</span>
      {cursor ? <span className="cursor" aria-hidden="true" /> : null}
    </span>
  );
}
