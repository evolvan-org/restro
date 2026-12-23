import { useEffect } from 'react';

type Listener = () => void;

const listeners = new Set<Listener>();

/** Asks the paywall dialog to open; called when the API refuses a write because the plan lapsed. */
export function emitPaywall(): void {
  for (const listener of listeners) listener();
}

/** `listener` must be stable (e.g. from `useCallback`), or it re-subscribes on every render. */
export function usePaywallEvents(listener: Listener): void {
  useEffect(() => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listener]);
}
