import { useSyncExternalStore } from "react";

// A tiny router over the History API: paths are /, /room/<id> and /local.

const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((l) => {
    l();
  });
};

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  if (listeners.size === 1) addEventListener("popstate", notify);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) removeEventListener("popstate", notify);
  };
}

/** The current path. The build-time prerender (and hydration) render "/". */
export function usePath(): string {
  return useSyncExternalStore(
    subscribe,
    () => location.pathname,
    () => "/",
  );
}

export function navigate(path: string, replace = false) {
  if (path === location.pathname) return;
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  notify();
  scrollTo(0, 0);
}

/** Props for an <a> that navigates without a page load (Ctrl/Cmd-click still opens a new tab). */
export function linkTo(path: string) {
  return {
    href: path,
    onClick: (e: { preventDefault: () => void; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button: number }) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      navigate(path);
    },
  };
}

export function roomPath(id: string) {
  return `/room/${encodeURIComponent(id)}`;
}
