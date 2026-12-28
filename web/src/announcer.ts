import { useSyncExternalStore } from "react";

// Lets any code announce, effects included, without setting component state.

export const CLEAR_AFTER_MS = 7000;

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
    // Spoken by now; cleared so a screen reader browsing the page later doesn't find stale news.
    setTimeout(() => {
      if (mine !== seq) return;
      message = "";
      listeners.forEach((l) => {
        l();
      });
    }, CLEAR_AFTER_MS);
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
