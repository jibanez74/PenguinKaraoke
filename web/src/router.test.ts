import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { linkTo, navigate, roomPath, usePath } from "./router";

beforeEach(() => {
  history.replaceState(null, "", "/");
  vi.stubGlobal("scrollTo", vi.fn());
});

it("navigates without reloading, and follows the back button", () => {
  const { result } = renderHook(() => usePath());
  expect(result.current).toBe("/");
  act(() => {
    navigate("/local");
  });
  expect(result.current).toBe("/local");
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
  act(() => {
    history.replaceState(null, "", "/room/abcd");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(result.current).toBe("/room/abcd");
});

it("doesn't push the same page twice, and can replace instead", () => {
  const length = history.length;
  navigate("/");
  expect(history.length).toBe(length);
  navigate("/local", true);
  expect(history.length).toBe(length);
  expect(location.pathname).toBe("/local");
});

it("links are real links: plain clicks navigate, modified clicks are left to the browser", () => {
  const link = linkTo("/local");
  expect(link.href).toBe("/local");
  const click = (over = {}) => ({ preventDefault: vi.fn(), metaKey: false, ctrlKey: false, shiftKey: false, button: 0, ...over });

  const newTab = click({ ctrlKey: true });
  link.onClick(newTab);
  expect(newTab.preventDefault).not.toHaveBeenCalled();
  expect(location.pathname).toBe("/");

  const plain = click();
  link.onClick(plain);
  expect(plain.preventDefault).toHaveBeenCalled();
  expect(location.pathname).toBe("/local");
});

it("room paths are encoded", () => {
  expect(roomPath("a b/c")).toBe("/room/a%20b%2Fc");
});
