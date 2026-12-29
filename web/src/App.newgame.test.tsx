import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "./App";
import { EMPTY_GAME, gameStore } from "./game";
import { json, mockFetch } from "./test/fetch";

it("a new game clears the score but remembers which words were used", async () => {
  mockFetch(() => json({ judge: false, tts: false, model: "" }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  gameStore.set({ scores: [3, 1], turn: 1, hist: [{ id: "a", p: 0, w: "love", l: "en", ok: true, pts: 1, by: "players" }], used: ["en:love"] });
  render(<App />);
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole("button", { name: "New game" }));
  expect(gameStore.get()).toEqual({ ...EMPTY_GAME, used: ["en:love"] });
});
