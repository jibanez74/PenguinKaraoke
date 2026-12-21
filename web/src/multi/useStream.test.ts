import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useStream } from "./useStream";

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

const source = () => {
  if (!FakeSource.last) throw new Error("no EventSource was opened");
  return FakeSource.last;
};

beforeEach(() => {
  FakeSource.last = undefined;
  vi.stubGlobal("EventSource", FakeSource);
});

const parse = (d: unknown) => (typeof d === "object" && d !== null && "n" in d ? (d as { n: number }) : null);

it("follows the stream: open, messages, bad messages ignored, reconnecting", () => {
  const { result } = renderHook(() => useStream("/api/rooms/events", parse));
  expect(result.current.status).toBe("connecting");
  act(() => {
    source().onopen?.();
    source().onmessage?.({ data: '{"n":1}' });
    source().onmessage?.({ data: "{broken" });
  });
  expect(result.current).toEqual({ data: { n: 1 }, status: "open" });
  act(() => {
    source().onerror?.();
  });
  expect(result.current.status).toBe("reconnecting");
  act(() => {
    source().readyState = FakeSource.CLOSED;
    source().onerror?.();
  });
  expect(result.current.status).toBe("closed");
});

it("starts over for a new address and closes the old stream", () => {
  const initialProps: { url: string | null } = { url: "/a" };
  const { result, rerender } = renderHook(({ url }) => useStream(url, parse), { initialProps });
  const first = source();
  act(() => {
    first.onmessage?.({ data: '{"n":1}' });
  });
  rerender({ url: "/b" });
  expect(first.closed).toBe(true);
  expect(result.current).toEqual({ data: null, status: "connecting" });
  rerender({ url: null });
  expect(source().closed).toBe(true);
});
