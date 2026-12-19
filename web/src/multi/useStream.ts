import { useEffect, useState } from "react";

export type StreamStatus = "connecting" | "open" | "reconnecting" | "closed";

/**
 * Follows a Server-Sent Events stream and returns the latest message, parsed.
 * EventSource reconnects by itself after network blips (phone sleeps, Wi-Fi drops).
 */
export function useStream<T>(url: string | null, parse: (data: unknown) => T | null): { data: T | null; status: StreamStatus } {
  const [state, setState] = useState<{ url: string | null; data: T | null; status: StreamStatus }>({ url, data: null, status: "connecting" });

  useEffect(() => {
    if (!url) return;
    const source = new EventSource(url);
    source.onopen = () => {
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
      setState((s) => ({ ...s, url, status: source.readyState === EventSource.CLOSED ? "closed" : "reconnecting" }));
    };
    return () => {
      source.close();
    };
  }, [url, parse]);

  // A new URL starts from scratch.
  return state.url === url ? { data: state.data, status: state.status } : { data: null, status: "connecting" };
}
