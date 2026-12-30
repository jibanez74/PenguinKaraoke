import { act, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { settingsStore } from "../game";
import { Recorder } from "../recorder";
import type { RoomView, TurnView } from "./api";
import { mockFetch } from "../test/fetch";
import { onIphone, stubMic } from "../test/mic";
import { jose, raissa, roomView } from "../test/rooms";
import { Game } from "./Game";

const verdict = { heard: "", sang: true, word_found: true, real_song: true, song: "", artist: "", pass: true, say: "Point!" };

const room = (turn: Partial<TurnView>, over: Partial<RoomView> = {}): RoomView =>
  roomView({
    phase: "playing",
    turn: { n: 1, singer: jose.login, word: "love", lang: "en", points: 1, stage: "singing", skipped: false, pass: false, missed: false, ...turn },
    ...over,
  });

const recorder = new Recorder();
const game = (r: RoomView, user = jose) => <Game room={r} user={user} skew={0} recorder={recorder} onError={vi.fn()} />;

beforeEach(() => {
  vi.spyOn(recorder, "start").mockResolvedValue(true);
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
    return Promise.resolve(true);
  });
  vi.spyOn(recorder, "release").mockImplementation(() => {
    calls.push("release");
  });
  render(<StrictMode>{game(room({}))}</StrictMode>);
  expect(calls).toEqual(["start", "release", "start"]);
});

it("turns the mic off when your turn ended while you were reconnecting", () => {
  const release = vi.spyOn(recorder, "release");
  const { rerender } = render(game(room({})));
  rerender(game(room({ n: 2, singer: raissa.login, stage: "ready", word: "" })));
  expect(release).toHaveBeenCalled();
});

it("says it's recording only when it is", async () => {
  vi.spyOn(recorder, "start").mockResolvedValue(false);
  render(game(room({})));
  await act(() => Promise.resolve());
  expect(screen.queryByText("Recording")).toBeNull();
});

it("doesn't say it's recording on your next turn before the mic is on again", async () => {
  const { rerender } = render(game(room({})));
  expect(await screen.findByText("Recording")).toBeDefined();
  rerender(game(room({ n: 2, singer: raissa.login })));
  vi.spyOn(recorder, "start").mockReturnValue(new Promise(() => undefined)); // the mic takes a while
  rerender(game(room({ n: 3 })));
  await act(() => Promise.resolve());
  expect(screen.queryByText("Recording")).toBeNull();
});

it.each([
  ["refused", (_: (v: boolean) => void, refuse: () => void) => { refuse(); }],
  ["answered", (answer: (v: boolean) => void) => { answer(false); }],
])("still says it's recording when an earlier turn's mic prompt is %s late", async (_, settle) => {
  let answer: (v: boolean) => void = () => undefined;
  let refuse: () => void = () => undefined;
  vi.spyOn(recorder, "start").mockReturnValueOnce(
    new Promise((resolve, reject) => {
      answer = resolve;
      refuse = () => { reject(new Error("blocked")); };
    }),
  );
  const { rerender } = render(game(room({})));
  rerender(game(room({ n: 2, singer: raissa.login })));
  rerender(game(room({ n: 3 })));
  expect(await screen.findByText("Recording")).toBeDefined();
  await act(() => {
    settle(answer, refuse);
    return Promise.resolve();
  });
  expect(screen.queryByText("Recording")).not.toBeNull();
});

it.each([
  ["once a game on iPhone", true, 1],
  ["every turn elsewhere, where the permission is remembered", false, 2],
])("opens the mic %s", async (_, iphone, opened) => {
  if (iphone) onIphone();
  const mics = stubMic();
  const calls = mockFetch(() => new Response(null, { status: 204 }));
  const own = new Recorder();
  const show = (turn: Partial<TurnView>) => <Game room={room(turn)} user={jose} skew={0} recorder={own} onError={vi.fn()} />;
  const { rerender, unmount } = render(show({ stage: "ready", word: "" }));
  for (const n of [1, 3]) {
    rerender(show({ n, stage: "ready", word: "" }));
    rerender(show({ n }));
    expect(await screen.findByText("Recording")).toBeDefined();
    rerender(show({ n, stage: "sending" }));
    await vi.waitFor(() => { expect(calls).toHaveLength(n === 1 ? 1 : 2); });
    expect(mics.at(-1)?.readyState).toBe(iphone ? "live" : "ended");
    rerender(show({ n: n + 1, singer: raissa.login }));
  }
  expect(mics).toHaveLength(opened);
  unmount();
  expect(mics.map((m) => m.readyState)).not.toContain("live");
});
