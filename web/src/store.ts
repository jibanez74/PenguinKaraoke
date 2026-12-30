import { useSyncExternalStore } from "react";

type Update<T> = T | ((prev: T) => T);

// Reads `defaults` during prerender and hydration, so the HTML matches, then the saved
// value. Changes from other tabs arrive through the `storage` event.
export interface PersistentStore<T> {
  get: () => T;
  set: (update: Update<T>) => void;
  subscribe: (onChange: () => void) => () => void;
  defaults: T;
}

export function createPersistentStore<T extends object>(key: string, defaults: T, fixUp: (value: T) => T = (v) => v): PersistentStore<T> {
  let value: T | undefined;
  const listeners = new Set<() => void>();

  const read = (): T => {
    try {
      const raw = localStorage.getItem(key);
      const saved = raw ? (JSON.parse(raw) as unknown) : null;
      // Saved data may come from an older version: keep only an object, over the defaults.
      return fixUp(typeof saved === "object" && saved !== null ? { ...defaults, ...(saved as Partial<T>) } : defaults);
    } catch {
      return defaults;
    }
  };

  const get = (): T => (value ??= read());

  const notify = () => {
    listeners.forEach((l) => {
      l();
    });
  };

  const onStorage = (e: StorageEvent) => {
    if (e.key !== key) return;
    value = read();
    notify();
  };
  // Always, not only while a page is subscribed: the value outlives the page, and would be saved over a newer one.
  // There's no window while prerendering.
  if (typeof window !== "undefined") addEventListener("storage", onStorage);

  return {
    defaults,
    get,
    set(update) {
      value = typeof update === "function" ? update(get()) : update;
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* private mode or storage full: the game still works for this visit */
      }
      notify();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

export function usePersistentState<T>(store: PersistentStore<T>): [T, (update: Update<T>) => void] {
  const value = useSyncExternalStore(store.subscribe, store.get, () => store.defaults);
  return [value, store.set];
}
