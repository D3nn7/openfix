import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

export const NAV_SHORTCUTS: Record<string, string> = {
  d: '/dashboard',
  f: '/findings',
  a: '/applications',
  r: '/runs',
  n: '/notifications',
  s: '/settings',
};

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function useGoToShortcuts(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let armedUntil = 0;
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const now = Date.now();
      if (now < armedUntil) {
        armedUntil = 0;
        const target = NAV_SHORTCUTS[event.key];
        if (target) {
          event.preventDefault();
          navigate(target);
        }
        return;
      }
      if (event.key === 'g') armedUntil = now + 1200;
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navigate]);
}
