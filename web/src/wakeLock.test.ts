import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWakeLock } from "./wakeLock";

let held: { released: boolean; release: () => Promise<void> }[] = [];
const request = vi.fn();

const visibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};
const flush = () => act(() => Promise.resolve());
const active = () => held.filter((l) => !l.released).length;

beforeEach(() => {
  held = [];
  request.mockReset().mockImplementation(() => {
    const lock = {
      released: false,
      release: () => {
        lock.released = true;
        return Promise.resolve();
      },
    };
    held.push(lock);
    return Promise.resolve(lock);
  });
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("useWakeLock", () => {
  it("holds the screen on only while asked, and lets go after", async () => {
    const { rerender, unmount } = renderHook(
      ({ on }) => {
        useWakeLock(on);
      },
      { initialProps: { on: false } },
    );
    await flush();
    expect(request).not.toHaveBeenCalled();
    rerender({ on: true });
    await flush();
    expect(request).toHaveBeenCalledWith("screen");
    expect(active()).toBe(1);
    rerender({ on: false });
    await flush();
    expect(active()).toBe(0);
    rerender({ on: true });
    await flush();
    unmount();
    await flush();
    expect(active()).toBe(0);
  });

  it("asks again when the page comes back, since the browser drops it when hidden", async () => {
    renderHook(() => {
      useWakeLock(true);
    });
    await flush();
    void held[0]?.release();
    visibility("hidden");
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    visibility("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(active()).toBe(1);
    visibility("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("lets go of a lock that arrives after the game moved on", async () => {
    let grant: (l: unknown) => void = vi.fn();
    request.mockImplementationOnce(() => new Promise((ok) => (grant = ok)));
    const { rerender } = renderHook(
      ({ on }) => {
        useWakeLock(on);
      },
      { initialProps: { on: true } },
    );
    rerender({ on: false });
    const late = { released: false, release: vi.fn(() => Promise.resolve()) };
    grant(late);
    await flush();
    expect(late.release).toHaveBeenCalled();
  });

  it("carries on when the browser refuses or has no screen lock", async () => {
    request.mockRejectedValueOnce(new DOMException("battery saver", "NotAllowedError"));
    renderHook(() => {
      useWakeLock(true);
    });
    await flush();
    vi.stubGlobal("navigator", {});
    expect(() =>
      renderHook(() => {
        useWakeLock(true);
      }),
    ).not.toThrow();
  });
});
