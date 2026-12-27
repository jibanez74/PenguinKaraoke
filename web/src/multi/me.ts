import { useEffect, useSyncExternalStore } from "react";
import { usePwa } from "../pwa";
import { me, type User } from "./api";

export interface MeState {
  /** undefined: still checking; null: not signed in through Tailscale. */
  user: User | null | undefined;
  unreachable: boolean;
}

const CHECKING: MeState = { user: undefined, unreachable: false };
let state = CHECKING;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** One request at a time, shared by every component that asks. */
export function refreshMe(): Promise<void> {
  pending ??= me()
    .then((u) => {
      state = u === "unreachable" ? { user: null, unreachable: true } : { user: u, unreachable: false };
      listeners.forEach((l) => {
        l();
      });
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** Who's signed in, shared across pages; asks again when the connection comes back. */
export function useMe(): MeState {
  const { online } = usePwa();
  useEffect(() => {
    void refreshMe();
  }, [online]);
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => CHECKING,
  );
}

export function resetMeForTests() {
  state = CHECKING;
  pending = null;
}
