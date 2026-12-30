import { useEffect, useEffectEvent, useRef, useState } from "react";
import { announce } from "../announcer";

export type StreamStatus = "connecting" | "open" | "reconnecting" | "gone";

const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 15_000;

/**
 * Follows a live stream. EventSource reconnects by itself after network blips (a sleeping phone, Wi-Fi drops), but
 * gives up when the server answers with an error, such as while it restarts. Then this opens a new one, after
 * asking `isGone` whether there's still something to follow.
 */
export function useStream<T>(url: string | null, parse: (data: unknown) => T | null, isGone: () => Promise<boolean> = () => Promise.resolve(false)): { data: T | null; status: StreamStatus } {
  const [state, setState] = useState<{ url: string | null; data: T | null; status: StreamStatus }>({ url, data: null, status: "connecting" });
  const checkGone = useEffectEvent(isGone);

  useEffect(() => {
    if (!url) return;
    let source: EventSource;
    let pause = FIRST_PAUSE_MS;
    let timer = 0;
    let stopped = false;

    const retry = async () => {
      const gone = await checkGone();
      if (stopped) return;
      if (gone) {
        setState({ url, data: null, status: "gone" });
        return;
      }
      timer = window.setTimeout(open, pause);
      pause = Math.min(2 * pause, LONGEST_PAUSE_MS);
    };
    const open = () => {
      source = new EventSource(url);
      source.onopen = () => {
        pause = FIRST_PAUSE_MS;
        setState((s) => ({ ...s, url, status: "open" }));
      };
      source.onmessage = (e: MessageEvent<string>) => {
        try {
          const parsed = parse(JSON.parse(e.data) as unknown);
          setState({ url, data: parsed, status: "open" });
        } catch {
          /* ignore a malformed message */
        }
      };
      source.onerror = () => {
        setState((s) => ({ ...s, url, status: "reconnecting" }));
        if (source.readyState === EventSource.CLOSED) void retry();
      };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      source.close();
    };
  }, [url, parse]);

  const { data, status } = state.url === url ? state : { data: null, status: "connecting" as const };
  const lost = status === "reconnecting" && data !== null;
  const wasLostRef = useRef(false);
  useEffect(() => {
    if (lost) announce("Connection lost. Reconnecting…");
    else if (wasLostRef.current && status === "open") announce("Connected again.");
    wasLostRef.current = lost;
  }, [lost, status]);

  return { data, status };
}
