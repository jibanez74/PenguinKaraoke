import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "./App";
import { EMPTY_GAME, gameStore, settingsStore } from "./game";
import { json, mockFetch } from "./test/fetch";
import { wordsStore } from "./words";

it("a new game clears the score but remembers which words were used", async () => {
  mockFetch(() => json({ judge: false, tts: false, model: "" }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  gameStore.set({ scores: [3, 1], turn: 1, hist: [{ id: "a", p: 0, w: "love", l: "en", ok: true, pts: 1, by: "players" }], used: ["en:love"], open: true });
  render(<App />);
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole("button", { name: "New game" }));
  expect(gameStore.get()).toEqual({ ...EMPTY_GAME, used: ["en:love"] });
});

it("says so when there are no words to draw, until there are", async () => {
  mockFetch(() => json({ judge: false, tts: false, model: "" }));
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const none = { 1: [], 2: [], 3: [] };
  const before = wordsStore.get();
  wordsStore.set({ en: none, es: none, pt: none });
  gameStore.set(EMPTY_GAME);
  try {
    render(<App />);
    await act(() => Promise.resolve());
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    expect(screen.getByText(/There are no words to draw/)).toBeTruthy();
    act(() => {
      settingsStore.set((s) => ({ ...s, custom: "mofongo" }));
    });
    expect(screen.queryByText(/There are no words to draw/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => Promise.resolve());
    expect(gameStore.get().used).toEqual(["me:mofongo"]);
  } finally {
    wordsStore.set(before);
    settingsStore.set((s) => ({ ...s, custom: "" }));
  }
});
