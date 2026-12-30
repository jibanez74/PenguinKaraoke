import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settingsStore } from "../game";
import { Recorder } from "../recorder";
import type { RoomView, TurnView } from "./api";
import { announcements } from "../test/announcements";
import { json, mockFetch, type Call } from "../test/fetch";
import { onIphone, promptingMic, stubMic } from "../test/mic";
import { stubPlayer } from "../test/player";
import { ana, jose, raissa, roomView, seenBy } from "../test/rooms";
import { Game } from "./Game";

const verdict = { heard: "", sang: true, word_found: true, real_song: true, song: "", artist: "", pass: true, say: "Point!" };

const room = (turn: Partial<TurnView>, over: Partial<RoomView> = {}): RoomView =>
  roomView({
    phase: "playing",
    turn: { n: 1, singer: jose.id, word: "love", lang: "en", points: 1, stage: "singing", skipped: false, pass: false, missed: false, ...turn },
    ...over,
  });

const recorder = new Recorder();
const game = (r: RoomView, user = jose) => <Game room={seenBy(user, r)} skew={0} recorder={recorder} onError={vi.fn()} />;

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
])("stops the judge's voice when %s", async (_, ends) => {
  vi.useFakeTimers();
  try {
    settingsStore.set((s) => ({ ...s, sound: false, voice: true }));
    const calls = mockFetch(() => new Response("sound"));
    const { played, paused } = stubPlayer();
    const { rerender, unmount } = render(game(room({ stage: "judging" })));
    rerender(game(room({ stage: "verdict", pass: true, verdict })));
    expect(calls.map((c) => c.url)).toEqual(["/api/rooms/abcd23/turns/1/speech"]);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect([played.length, paused.length]).toEqual([1, 0]);
    if (ends) unmount();
    else {
      rerender(game(room({ n: 2, singer: raissa.id, stage: "ready", word: "" })));
      expect(paused).toEqual([]);
      rerender(game(room({ n: 2, singer: raissa.id })));
    }
    expect(paused).toEqual(played);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["only the result while the judge speaks", true, 200, ["1 point for José!"]],
  ["the whole verdict with the judge's voice off", false, 200, ["1 point for José! The judge says: Point!"]],
  ["the judge's line after all if no voice can say it", true, 502, ["1 point for José!", "The judge says: Point!"]],
])("tells screen readers %s", async (_, voice, status, told) => {
  vi.useFakeTimers();
  try {
    settingsStore.set((s) => ({ ...s, sound: false, voice }));
    mockFetch(() => new Response("sound", { status }));
    stubPlayer();
    const { rerender } = render(game(room({ stage: "judging" })));
    await act(() => vi.advanceTimersByTimeAsync(100));
    const said = announcements();
    rerender(game(room({ stage: "verdict", pass: true, verdict })));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(said).toEqual(told);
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
  rerender(game(room({}, { hostGone: true }), { id: 9, name: "Leo" }));
  expect(end()).toBeNull();
});

it("counts down the host's decision, and says when they ran out of time", async () => {
  const { rerender } = render(game(room({ stage: "deciding", endsAt: Date.now() + 30_000 }), raissa));
  expect(await screen.findByText(/^The host has (30|29) seconds to decide/)).toBeDefined();
  rerender(game(room({ stage: "verdict", missed: true, note: "the host didn't decide" }), raissa));
  expect(screen.getByText(/The host didn't decide in time/)).toBeDefined();
});

it.each([
  ["the host", jose, false, true],
  ["a player", raissa, false, false],
  ["a player once the host is gone", raissa, true, true],
  ["a visitor once the host is gone", ana, true, false],
])("lets %s decide, or not, and says so", async (_, user, hostGone, decides) => {
  const said = announcements();
  const { rerender } = render(game(room({}), user));
  rerender(game(room({ stage: "deciding" }, { hostGone }), user));
  expect(screen.queryByRole("button", { name: /^Sang it/ }) !== null).toBe(decides);
  await vi.waitFor(() => { expect(said.at(-1)).toMatch(decides ? /^You decide: did José/ : /^Waiting for the host/); });
});

it("tells players it's up to them if the host drops off before deciding", async () => {
  const said = announcements();
  const { rerender } = render(game(room({ stage: "deciding" }), raissa));
  rerender(game(room({ stage: "deciding", endsAt: Date.now() + 35_000 }, { hostGone: true }), raissa));
  await vi.waitFor(() => { expect(said).toEqual(["You decide: did José sing a line with the word? You have 35 seconds."]); });
});

it("moves the keyboard to the outcome once you've decided", () => {
  mockFetch(() => new Response(null, { status: 204 }));
  const { rerender } = render(game(room({ stage: "deciding" })));
  const sang = screen.getByRole("button", { name: /^Sang it/ });
  sang.focus();
  fireEvent.click(sang);
  rerender(game(room({ stage: "verdict", pass: true })));
  expect(document.activeElement).toBe(screen.getByText("1 point for José!"));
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
  rerender(game(room({ n: 2, singer: raissa.id, stage: "ready", word: "" })));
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
  rerender(game(room({ n: 2, singer: raissa.id })));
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
  rerender(game(room({ n: 2, singer: raissa.id })));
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
  const show = (turn: Partial<TurnView>) => <Game room={room(turn)} skew={0} recorder={own} onError={vi.fn()} />;
  const { rerender, unmount } = render(show({ stage: "ready", word: "" }));
  for (const n of [1, 3]) {
    rerender(show({ n, stage: "ready", word: "" }));
    rerender(show({ n }));
    expect(await screen.findByText("Recording")).toBeDefined();
    rerender(show({ n, stage: "sending" }));
    await vi.waitFor(() => { expect(calls).toHaveLength(n === 1 ? 1 : 2); });
    expect(mics.at(-1)?.readyState).toBe(iphone ? "live" : "ended");
    rerender(show({ n: n + 1, singer: raissa.id }));
  }
  expect(mics).toHaveLength(opened);
  unmount();
  expect(mics.map((m) => m.readyState)).not.toContain("live");
});

describe("Done", () => {
  const onError = vi.fn();
  const own = () => <Game room={room({})} skew={0} recorder={new Recorder()} onError={onError} />;
  const tapDone = async () => {
    const button = screen.getByRole("button", { name: /^Done/ });
    button.focus();
    fireEvent.click(button);
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  const paths = (calls: Call[]) => calls.map((c) => c.url.replace("/api/rooms/abcd23/turns/1/", ""));
  beforeEach(() => {
    onError.mockClear();
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); });

  it("leaves nothing to tap while the recording is sent, and says so", async () => {
    const said = announcements();
    stubMic();
    mockFetch(() => new Promise(() => undefined));
    render(own());
    await act(() => vi.advanceTimersByTimeAsync(0));
    await tapDone();
    expect(screen.queryAllByRole("button", { name: /^(Done|New word)/ })).toEqual([]);
    expect(document.activeElement).toBe(screen.getByText("Sending your recording…"));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(said).toContain("Sending your recording.");
  });

  it("waits for a new word on its way, so the judge gets the right one", async () => {
    stubMic();
    const calls = mockFetch(({ url }) => (url.endsWith("/new-word") ? new Response(null, { status: 204 }) : new Promise(() => undefined)));
    const recorder = new Recorder();
    const show = (turn: Partial<TurnView>) => <Game room={room(turn)} skew={0} recorder={recorder} onError={onError} />;
    const { rerender } = render(show({}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole("button", { name: "New word" }));
    await tapDone();
    expect(calls).toHaveLength(1);
    rerender(show({ word: "sun", skipped: true }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await tapDone();
    expect(paths(calls).at(-1)).toBe("recording");
  });

  it("isn't undone by a new word that arrives late", async () => {
    const mics = stubMic();
    mockFetch(() => new Promise(() => undefined));
    const recorder = new Recorder();
    const show = (turn: Partial<TurnView>) => <Game room={room(turn)} skew={0} recorder={recorder} onError={onError} />;
    const { rerender } = render(show({}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await tapDone();
    rerender(show({ word: "sun", skipped: true }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mics.map((m) => m.readyState)).toEqual(["ended"]);
  });

  it("comes back if the server refuses the recording, and then leaves it to the host", async () => {
    stubMic();
    const calls = mockFetch(({ url }) => (url.endsWith("/recording") ? json({ error: "could not read the recording" }, 400) : new Response(null, { status: 204 })));
    render(own());
    await act(() => vi.advanceTimersByTimeAsync(0));
    await tapDone();
    expect(onError).toHaveBeenCalledWith("could not read the recording");
    await tapDone();
    expect(paths(calls)).toEqual(["recording", "done"]);
  });

  it("stops trying once the turn has moved on", async () => {
    stubMic();
    const calls = mockFetch(() => json({}, 502));
    const recorder = new Recorder();
    const show = (turn: Partial<TurnView>) => <Game room={room(turn)} skew={0} recorder={recorder} onError={onError} />;
    const { rerender } = render(show({}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await tapDone();
    rerender(show({ stage: "verdict", missed: true }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(calls).toHaveLength(1);
  });

  it("hands the turn to the host when the mic is blocked", async () => {
    const { mics } = promptingMic();
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("blocked"));
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    render(own());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("the host decides"));
    await tapDone();
    expect(screen.getByText("Ending your turn…")).toBeDefined();
    expect(paths(calls)).toEqual(["done"]);
    expect(mics).toEqual([]);
  });

  it("is the singer's to tap: running out of time without a recording stays a miss", async () => {
    promptingMic();
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("blocked"));
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    const recorder = new Recorder();
    const show = (turn: Partial<TurnView>) => <Game room={room(turn)} skew={0} recorder={recorder} onError={onError} />;
    const { rerender } = render(show({}));
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender(show({ stage: "sending" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(calls).toEqual([]);
    expect(screen.getByText("Time's up! There's no recording to send.")).toBeDefined();
  });
});
