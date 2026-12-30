import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announcements } from "../test/announcements";
import { refuse, source, stubEventSource } from "../test/eventsource";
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
});

describe("when the server refuses the stream, which the browser doesn't retry", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("opens it again after growing pauses, keeping the last data", async () => {
    const { result } = renderHook(() => useStream("/a", parse));
    act(() => { source().onmessage?.({ data: '{"n":1}' }); });
    for (const pause of [1000, 2000, 4000, 8000, 15000, 15000]) {
      const refused = source();
      await act(async () => {
        refuse();
        await vi.advanceTimersByTimeAsync(pause - 1);
      });
      expect(source()).toBe(refused);
      expect(result.current).toEqual({ data: { n: 1 }, status: "reconnecting" });
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(source()).not.toBe(refused);
    }
    act(() => { source().onopen?.(); });
    expect(result.current.status).toBe("open");
    const last = source();
    await act(async () => {
      refuse();
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(source()).not.toBe(last); // the pauses start small again
  });

  it("stops once what it follows is gone", async () => {
    const { result } = renderHook(() => useStream("/a", parse, () => Promise.resolve(true)));
    act(() => { source().onmessage?.({ data: '{"n":1}' }); });
    const last = source();
    await act(async () => {
      refuse();
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current).toEqual({ data: null, status: "gone" });
    expect(source()).toBe(last);
  });

  it("doesn't open it again after leaving the page", async () => {
    const { unmount } = renderHook(() => useStream("/a", parse));
    const last = source();
    act(refuse);
    unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(source()).toBe(last);
  });
});

it("tells screen readers once when the connection drops, and once when it's back", async () => {
  const said = announcements();
  renderHook(() => useStream("/a", parse));
  act(() => { source().onerror?.(); }); // nothing has loaded yet, and the page says so
  act(() => { source().onmessage?.({ data: '{"n":1}' }); });
  act(() => { source().onerror?.(); });
  act(() => { source().onerror?.(); });
  await vi.waitFor(() => { expect(said).toEqual(["Connection lost. Reconnecting…"]); });
  act(() => { source().onopen?.(); });
  await vi.waitFor(() => { expect(said).toEqual(["Connection lost. Reconnecting…", "Connected again."]); });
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
