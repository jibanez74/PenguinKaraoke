import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { announce, useAnnouncement } from "./announcer";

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
