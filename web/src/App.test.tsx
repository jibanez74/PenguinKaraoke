import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { DEFAULT_SETTINGS, EMPTY_GAME, gameStore, settingsStore, type Saved } from "./game";
import { Recorder } from "./recorder";
import { json, mockFetch } from "./test/fetch";
import { stubMic } from "./test/mic";
import { stubPlayer } from "./test/player";
import { GAME_KEY, savedElsewhere } from "./test/otherTab";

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

describe("once the judge has ruled", () => {
  const onScreen = { ignore: "[role=status]" }; // what's announced to screen readers says the same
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

  it.each([
    ["only the result while the judge speaks", true, 200, /^\d points? for Player 1!$/],
    ["the whole verdict with the judge's voice off", false, 200, /^\d points? for Player 1! The judge says: Point!$/],
    ["the judge's line after all if no voice can say it", true, 502, /^The judge says: Point!$/],
  ])("tells screen readers %s", async (_, voice, status, told) => {
    gameStore.set(EMPTY_GAME);
    settingsStore.set((s) => ({ ...s, voice }));
    mockFetch(({ url }) => {
      if (url === "/api/speak") return new Response("sound", { status });
      return json(url === "/api/judge" ? verdict : { judge: true, tts: true, model: "m" });
    });
    const { played } = stubPlayer();
    await singToVerdict();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toContainEqual(expect.stringMatching(told));
    expect(played).toHaveLength(voice && status === 200 ? 1 : 0);
  });

  it("leaves the verdict alone when the game is opened in another tab", async () => {
    gameStore.set(EMPTY_GAME);
    const first = await singToVerdict();
    const before = gameStore.get();
    await open();
    expect(gameStore.get()).toEqual(before);
    expect(within(first.container).getByText(/^\d points? for Player 1!$/, onScreen)).toBeDefined();
  });

  it("leaves the verdict alone when another tab starts a new game", async () => {
    gameStore.set(EMPTY_GAME);
    await singToVerdict();
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    expect(screen.getByText(/^\d points? for Player 1!$/, onScreen)).toBeDefined();
    expect(screen.getByRole("button", { name: "Next turn" })).toBeDefined();
  });

  it("leaves a turn alone when another tab starts a new game", async () => {
    gameStore.set(EMPTY_GAME);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    expect(document.title).toContain("Player 1 is singing");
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

describe("a win on screen while the game goes on in another tab", () => {
  const round = { id: "a", p: 0, w: "love", l: "en", ok: true, pts: 1, by: "players" } as const;
  const won: Saved = { scores: [DEFAULT_SETTINGS.target, 3], turn: 0, hist: [round], used: [], open: true };
  const playAgain = () => screen.queryByRole("button", { name: "Play again" });
  const drawCard = () => screen.getByRole("button", { name: "Draw a card" });
  beforeEach(async () => {
    mockFetch(() => json({ judge: false, tts: false, model: "" }));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    gameStore.set(won);
    render(<App />);
    await act(() => Promise.resolve());
    expect(playAgain()).not.toBeNull();
  });
  afterEach(() => {
    gameStore.set(EMPTY_GAME);
    settingsStore.set(DEFAULT_SETTINGS);
  });

  it.each<[string, Saved, string]>([
    ["starts again", EMPTY_GAME, "Player 1"],
    ["takes back the last round", { ...won, scores: [won.scores[0] - 1, 3], hist: [], open: false }, "Player 1"],
    ["is already on a verdict of the next game", { ...won, scores: [1, 0] }, "Player 2"],
  ])("goes away when that tab %s", (_, game, next) => {
    savedElsewhere(GAME_KEY, game);
    expect(playAgain()).toBeNull();
    expect(screen.getByText(`${next}, you're up. Draw a card.`)).toBeDefined();
  });

  it("lets you draw the next card once it's gone", async () => {
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    fireEvent.click(drawCard());
    await act(() => Promise.resolve());
    expect(document.title).toContain("Player 1 is singing");
  });

  it("changes to the new winner when that game has been won too", () => {
    savedElsewhere(GAME_KEY, { ...won, scores: [3, won.scores[0]], turn: 1 });
    expect(screen.getByRole("heading", { name: "Player 2 wins!" })).toBeDefined();
    expect(document.title).toContain("Player 2 wins!");
  });

  it("stays when only the target changes", () => {
    act(() => { settingsStore.set((s) => ({ ...s, target: s.target + 5 })); });
    expect(playAgain()).not.toBeNull();
  });

  it("moves the keyboard from Play again to Draw a card", () => {
    playAgain()?.focus();
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    expect(document.activeElement).toBe(drawCard());
  });

  it("leaves the keyboard where it is if it wasn't on Play again", () => {
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    expect(document.activeElement).toBe(document.body);
  });

  it("tells screen readers why it went", async () => {
    savedElsewhere(GAME_KEY, EMPTY_GAME);
    expect(await screen.findByText("The game has moved on in another tab.")).toBeDefined();
  });

  // Browsers differ on whether a click focuses a button, so the keyboard may be nowhere.
  it.each(["Play again", "Undo last round"])("moves the keyboard to Draw a card when %s is chosen here", (name) => {
    fireEvent.click(screen.getByRole("button", { name }));
    expect(document.activeElement).toBe(drawCard());
  });
});
