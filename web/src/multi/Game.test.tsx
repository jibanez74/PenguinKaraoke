import { act, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { settingsStore } from "../game";
import { Recorder } from "../recorder";
import type { RoomView, TurnView } from "./api";
import { Game } from "./Game";

const jose = { login: "jose@example.com", name: "José" };
const raissa = { login: "raissa@example.com", name: "Raissa" };
const verdict = { heard: "", sang: true, word_found: true, real_song: true, song: "", artist: "", pass: true, say: "Point!" };

const room = (turn: Partial<TurnView>, over: Partial<RoomView> = {}): RoomView => ({
  id: "abcd23",
  name: "Friday",
  host: jose.login,
  hostGone: false,
  phase: "playing",
  settings: { langs: ["en"], secs: 60, target: 0, judgeLang: "en" },
  players: [jose, raissa].map((u) => ({ ...u, score: 0, online: true })),
  turn: { n: 1, singer: jose.login, word: "love", lang: "en", points: 1, stage: "singing", skipped: false, pass: false, missed: false, ...turn },
  rounds: [],
  judge: true,
  serverNow: Date.now(),
  ...over,
});

const recorder = new Recorder();
const game = (r: RoomView, user = jose) => <Game room={r} user={user} skew={0} recorder={recorder} onError={vi.fn()} />;

beforeEach(() => {
  vi.spyOn(recorder, "start").mockResolvedValue();
});

it("turns the mic off when the game ends mid-song", () => {
  const release = vi.spyOn(recorder, "release");
  const { unmount } = render(game(room({})));
  expect(release).not.toHaveBeenCalled();
  unmount();
  expect(release).toHaveBeenCalledOnce();
});

it.each([
  ["the game ends", true],
  ["the next song starts, but not before", false],
])("stops the judge's voice when %s, without starting the fallback voice", async (_, ends) => {
  vi.useFakeTimers();
  try {
    settingsStore.set((s) => ({ ...s, sound: false, voice: true }));
    const speak = vi.fn();
    vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak });
    vi.stubGlobal("SpeechSynthesisUtterance", class { lang = ""; });
    const pause = vi.fn();
    vi.stubGlobal("Audio", class {
      private stop: () => void = () => undefined;
      play = () => new Promise<void>((_, reject) => { this.stop = () => { reject(new Error("interrupted")); }; });
      pause = () => {
        pause();
        this.stop();
      };
    });
    const { rerender, unmount } = render(game(room({ stage: "judging" })));
    rerender(game(room({ stage: "verdict", pass: true, verdict })));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(pause).not.toHaveBeenCalled();
    if (ends) unmount();
    else {
      rerender(game(room({ n: 2, singer: raissa.login, stage: "ready", word: "" })));
      expect(pause).not.toHaveBeenCalled();
      rerender(game(room({ n: 2, singer: raissa.login })));
    }
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(pause).toHaveBeenCalledOnce();
    expect(speak).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("offers End game to the host, and to players only once the host is gone", () => {
  const end = () => screen.queryByRole("button", { name: "End game" });
  const { rerender } = render(game(room({})));
  expect(end()).not.toBeNull();
  rerender(game(room({}), raissa));
  expect(end()).toBeNull();
  rerender(game(room({}, { hostGone: true }), raissa));
  expect(end()).not.toBeNull();
  rerender(game(room({}, { hostGone: true }), { login: "leo@example.com", name: "Leo" }));
  expect(end()).toBeNull();
});

it("counts down the host's decision, and says when they ran out of time", async () => {
  const { rerender } = render(game(room({ stage: "deciding", endsAt: Date.now() + 30_000 }), raissa));
  expect(await screen.findByText(/^The host has (30|29) seconds to decide/)).toBeDefined();
  rerender(game(room({ stage: "verdict", missed: true, note: "the host didn't decide" }), raissa));
  expect(screen.getByText(/The host didn't decide in time/)).toBeDefined();
});

it("starts recording again after StrictMode's extra unmount", () => {
  const calls: string[] = [];
  vi.spyOn(recorder, "start").mockImplementation(() => {
    calls.push("start");
    return Promise.resolve();
  });
  vi.spyOn(recorder, "release").mockImplementation(() => {
    calls.push("release");
  });
  render(<StrictMode>{game(room({}))}</StrictMode>);
  expect(calls).toEqual(["start", "release", "start"]);
});
