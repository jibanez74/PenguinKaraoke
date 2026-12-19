import { useSyncExternalStore } from "react";
import { announce } from "./announcer";

// Installing to the home screen and updating: registers the service worker
// (production builds only), keeps the browser's install prompt for our own
// button, and notices when a new version is ready.

/** Chromium's install prompt event (not in the DOM types yet). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface PwaState {
  /** A new version is downloaded and waiting. */
  update: boolean;
  /** "prompt": we can show the browser's install dialog; "ios": explain Share, Add to Home Screen. */
  install: "prompt" | "ios" | "none";
  online: boolean;
}

const SERVER: PwaState = { update: false, install: "none", online: true };
let state = SERVER;
let installEvent: InstallPromptEvent | null = null;
let waiting: ServiceWorker | null = null;
let updating = false;
const listeners = new Set<() => void>();

function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => {
    l();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const usePwa = () => useSyncExternalStore(subscribe, () => state, () => SERVER);

const standalone = () => matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
// iPadOS reports itself as a Mac; touch support gives it away.
const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** Called once from main.tsx, in the browser. */
export function startPwa() {
  set({ online: navigator.onLine, install: !standalone() && apple() ? "ios" : "none" });
  addEventListener("online", () => {
    set({ online: true });
  });
  addEventListener("offline", () => {
    set({ online: false });
  });
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallPromptEvent;
    set({ install: "prompt" });
  });
  addEventListener("appinstalled", () => {
    installEvent = null;
    set({ install: "none" });
    announce("Installed. Sing the word is on your home screen.");
  });

  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  // Some browsers refuse service workers (private windows, plain-HTTP addresses):
  // the game works the same without one, just not offline.
  const go = () => {
    register().catch(() => undefined);
  };
  if (document.readyState === "complete") go();
  else addEventListener("load", go, { once: true });
}

async function register() {
  const reg = (await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })) as ServiceWorkerRegistration | undefined;
  if (!reg) return;

  // A worker that finishes installing while an older one runs the page is an update.
  const watch = (worker: ServiceWorker | null) => {
    if (!worker) return;
    const check = () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        waiting = worker;
        set({ update: true });
        announce("A new version of Sing the word is ready.");
      }
    };
    check();
    worker.addEventListener("statechange", check);
  };
  watch(reg.waiting);
  reg.addEventListener("updatefound", () => {
    watch(reg.installing);
  });

  // Reload once the new version takes over, but only when the player asked for it.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating) location.reload();
  });

  // Phones keep the app open for days: look for a new version when it comes back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reg.update().catch(() => undefined);
  });
}

/** Switch to the waiting version and reload. */
export function applyUpdate() {
  if (!waiting) return;
  updating = true;
  waiting.postMessage("skip-waiting");
}

/** Shows the browser's own install dialog. */
export async function install() {
  if (!installEvent) return;
  const e = installEvent;
  installEvent = null;
  await e.prompt();
  await e.userChoice;
  set({ install: "none" });
}
