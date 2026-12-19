import { useSyncExternalStore } from "react";

// One polite live region for the whole app. Any code can announce (effects
// included) without setting component state.

let message = "";
let seq = 0;
const listeners = new Set<() => void>();

export function announce(text: string) {
  // Clearing first makes screen readers repeat identical messages.
  message = "";
  seq++;
  const mine = seq;
  listeners.forEach((l) => {
    l();
  });
  requestAnimationFrame(() => {
    if (mine !== seq) return;
    message = text;
    listeners.forEach((l) => {
      l();
    });
  });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAnnouncement(): string {
  return useSyncExternalStore(
    subscribe,
    () => message,
    () => "",
  );
}
