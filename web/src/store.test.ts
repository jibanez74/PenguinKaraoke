import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createPersistentStore, usePersistentState } from "./store";
import { savedElsewhere } from "./test/otherTab";

const defaults = { sound: true, volume: 0.7 };
const fresh = (key = "test.store") => createPersistentStore(key, defaults);

describe("createPersistentStore", () => {
  it("starts from the defaults, with saved values on top", () => {
    expect(fresh().get()).toEqual(defaults);
    localStorage.setItem("test.store", JSON.stringify({ volume: 0.2 }));
    expect(fresh().get()).toEqual({ sound: true, volume: 0.2 });
  });

  it.each(["{broken", "42", "null"])("ignores unusable saved data: %s", (raw) => {
    localStorage.setItem("test.store", raw);
    expect(fresh().get()).toEqual(defaults);
  });

  it("saves, updates from the previous value and tells subscribers", () => {
    const store = fresh();
    const seen = vi.fn();
    const stop = store.subscribe(seen);
    store.set((s) => ({ ...s, volume: 0.1 }));
    expect(store.get().volume).toBe(0.1);
    expect(JSON.parse(localStorage.getItem("test.store") ?? "")).toEqual({ sound: true, volume: 0.1 });
    expect(seen).toHaveBeenCalledOnce();
    stop();
    store.set(defaults);
    expect(seen).toHaveBeenCalledOnce();
  });

  it("picks up changes made in another tab", () => {
    const store = fresh();
    const seen = vi.fn();
    store.subscribe(seen);
    savedElsewhere("other.key", { sound: false });
    expect(seen).not.toHaveBeenCalled();
    savedElsewhere("test.store", { sound: false });
    expect(store.get().sound).toBe(false);
    expect(seen).toHaveBeenCalledOnce();
  });

  it("picks them up while no page uses it, so the next change doesn't undo them", () => {
    const store = fresh();
    store.subscribe(vi.fn())();
    store.set(defaults);
    savedElsewhere("test.store", { sound: false });
    store.set((s) => ({ ...s, volume: 0.1 }));
    expect(JSON.parse(localStorage.getItem("test.store") ?? "")).toEqual({ sound: false, volume: 0.1 });
  });

  it("keeps working when storage is full or blocked", () => {
    const setItem = vi.fn(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem, clear: vi.fn() });
    const store = fresh();
    store.set({ sound: false, volume: 0 });
    expect(setItem).toHaveBeenCalledOnce();
    expect(store.get()).toEqual({ sound: false, volume: 0 });
  });

  it("runs the fix-up on saved data from older versions", () => {
    localStorage.setItem("test.old", JSON.stringify({ volume: 5 }));
    const store = createPersistentStore("test.old", defaults, (v) => ({ ...v, volume: Math.min(v.volume, 1) }));
    expect(store.get().volume).toBe(1);
  });
});

it("usePersistentState re-renders on changes", () => {
  const store = fresh();
  const { result } = renderHook(() => usePersistentState(store));
  act(() => {
    result.current[1]({ sound: false, volume: 0.3 });
  });
  expect(result.current[0]).toEqual({ sound: false, volume: 0.3 });
});
