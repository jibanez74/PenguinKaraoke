import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { json, mockFetch, offline } from "../test/fetch";
import { refreshMe, resetMeForTests, useMe } from "./me";

beforeEach(resetMeForTests);

describe("useMe", () => {
  it("asks the server once for every component on the page", async () => {
    const calls = mockFetch(() => json({ login: "jose@tail.net", name: "José" }));
    const a = renderHook(() => useMe());
    const b = renderHook(() => useMe());
    expect(a.result.current.user).toBeUndefined();
    await waitFor(() => {
      expect(b.result.current.user?.name).toBe("José");
    });
    expect(a.result.current).toEqual({ user: { login: "jose@tail.net", name: "José", picture: undefined }, unreachable: false });
    expect(calls).toHaveLength(1);
  });

  it("tells signed out apart from unreachable, and recovers when asked again", async () => {
    offline();
    const { result } = renderHook(() => useMe());
    await waitFor(() => {
      expect(result.current).toEqual({ user: null, unreachable: true });
    });
    mockFetch(() => json(null));
    await act(refreshMe);
    expect(result.current).toEqual({ user: null, unreachable: false });
  });
});
