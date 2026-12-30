import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { EMPTY_GAME, gameStore, settingsStore, type Saved } from "./game";
import { Recorder } from "./recorder";
import { json, mockFetch } from "./test/fetch";
import { stubMic } from "./test/mic";

it.each([
  ["stays off if you leave while a card is being picked", true, 0],
  ["turns on once the card is picked", false, 1],
])("the mic %s", async (_, leave, starts) => {
  vi.useFakeTimers();
  try {
    mockFetch(() => json({ judge: true, tts: false, model: "m" }));
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.spyOn(Recorder, "supported").mockReturnValue(true);
    const start = vi.spyOn(Recorder.prototype, "start").mockResolvedValue(true);
    const { unmount } = render(<App />);
    await act(() => vi.advanceTimersByTimeAsync(10));
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(start).not.toHaveBeenCalled();
    if (leave) unmount();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(start).toHaveBeenCalledTimes(starts);
  } finally {
    vi.useRealTimers();
  }
});

describe("reloading before Next is tapped", () => {
  const verdict = { heard: "la", sang: true, word_found: true, real_song: true, song: "", artist: "", pass: true, say: "Point!" };
  const open = async () => {
    const view = render(<App />);
    await act(() => vi.advanceTimersByTimeAsync(10));
    return view;
  };
  /** Player 1 sings, and the judge passes them. */
  const singToVerdict = async () => {
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    fireEvent.click(screen.getByRole("button", { name: "Done, judge me" }));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(gameStore.get().hist).toHaveLength(1);
    return view;
  };
  /** The page opens again after that, with only what was saved. */
  const reloadOnVerdict = async (scores: Saved["scores"]) => {
    gameStore.set({ ...EMPTY_GAME, scores });
    const { unmount } = await singToVerdict();
    unmount();
    await open();
  };
  beforeEach(() => {
    vi.useFakeTimers();
    stubMic();
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    mockFetch(({ url }) => json(url === "/api/judge" ? verdict : { judge: true, tts: false, model: "m" }));
  });
  afterEach(() => {
    vi.useRealTimers();
    gameStore.set(EMPTY_GAME);
  });

  it("goes on to the next player", async () => {
    await reloadOnVerdict([0, 0]);
    expect(document.title).toContain("Player 2's turn");
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(document.title).toContain("Player 2 is singing");
    expect(gameStore.get().turn).toBe(1);
  });

  it("leaves the verdict alone when the game is opened in another tab", async () => {
    gameStore.set(EMPTY_GAME);
    const first = await singToVerdict();
    const before = gameStore.get();
    await open();
    expect(gameStore.get()).toEqual(before);
    expect(within(first.container).getByText(/^\d points? for Player 1!$/)).toBeDefined();
  });

  it("shows the win, however often it's reloaded, until a new game starts", async () => {
    await reloadOnVerdict([settingsStore.get().target - 1, 0]);
    expect(screen.getByRole("heading", { name: "Player 1 wins!" })).toBeDefined();
    cleanup();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Play again" }));
    cleanup();
    await open();
    expect(screen.queryByRole("heading", { name: "Player 1 wins!" })).toBeNull();
    expect(screen.getByText("Player 1, you're up. Draw a card.")).toBeDefined();
  });
});
