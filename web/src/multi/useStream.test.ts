import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { FakeSource, source, stubEventSource } from "../test/eventsource";
import { useStream } from "./useStream";

stubEventSource();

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
