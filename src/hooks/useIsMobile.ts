import { useSyncExternalStore } from 'react';

/** Phone layout breakpoint aligned with RC-FloorFEM v0.9.8 (max-width: 768px) */
const query = typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)') : null;

const subscribe = (onChange: () => void) => {
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};

export const useIsMobile = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => query?.matches ?? false,
    () => false
  );
