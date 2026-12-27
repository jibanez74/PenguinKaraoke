import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { announce, CLEAR_AFTER_MS, useAnnouncement } from "./announcer";

it("clears, then announces on the next frame; only the latest message is read", () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  const { result } = renderHook(() => useAnnouncement());

  act(() => {
    announce("3 points for José!");
    announce("Raissa's turn");
  });
  expect(result.current).toBe("");
  act(() => {
    frames.forEach((cb) => {
      cb(0);
    });
  });
  expect(result.current).toBe("Raissa's turn");
});

it("clears itself after being read, unless a newer message replaced it", () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
      setTimeout(() => {
        cb(0);
      }, 0),
    );
    const { result } = renderHook(() => useAnnouncement());
    act(() => {
      announce("Microphone ready.");
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("Microphone ready.");
    act(() => {
      vi.advanceTimersByTime(CLEAR_AFTER_MS - 2000);
      announce("Invite link copied.");
      vi.advanceTimersByTime(2001);
    });
    expect(result.current).toBe("Invite link copied.");
    act(() => {
      vi.advanceTimersByTime(CLEAR_AFTER_MS);
    });
    expect(result.current).toBe("");
  } finally {
    vi.useRealTimers();
  }
});
