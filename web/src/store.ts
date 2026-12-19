import { useSyncExternalStore } from "react";

type Update<T> = T | ((prev: T) => T);

/**
 * A value saved in localStorage that React reads with useSyncExternalStore.
 *
 * - During the build-time prerender and the first (hydrating) render the app
 *   sees `defaults`, so the HTML matches exactly; React then re-renders with the
 *   saved value. No hydration mismatches, no effects to copy storage into state.
 * - Changes made in another tab show up here too (the `storage` event).
 */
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
      if (listeners.size === 1) addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) removeEventListener("storage", onStorage);
      };
    },
  };
}

/** Like useState, but backed by a persistent store. */
export function usePersistentState<T>(store: PersistentStore<T>): [T, (update: Update<T>) => void] {
  const value = useSyncExternalStore(store.subscribe, store.get, () => store.defaults);
  return [value, store.set];
}
