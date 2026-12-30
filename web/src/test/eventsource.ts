import { beforeEach, vi } from "vitest";

/** Stands in for EventSource; tests drive it through source(). */
class FakeSource {
  static CLOSED = 2;
  static last: FakeSource | undefined;
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSource.last = this;
  }
  close() {
    this.closed = true;
  }
}

export const source = () => {
  if (!FakeSource.last) throw new Error("no EventSource was opened");
  return FakeSource.last;
};

/** The server answers the stream with an error, so the browser gives up on it. */
export const refuse = () => {
  source().readyState = FakeSource.CLOSED;
  source().onerror?.();
};

/** Call at the top of a test file that opens live updates. */
export function stubEventSource() {
  beforeEach(() => {
    FakeSource.last = undefined;
    vi.stubGlobal("EventSource", FakeSource);
  });
}
