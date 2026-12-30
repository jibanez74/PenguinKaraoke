import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { speak, stopSpeaking, type Line } from "./speech";
import { mockFetch } from "./test/fetch";
import { stubPlayer } from "./test/player";

const onUnheard = vi.fn();
const line = (over: Partial<Line> = {}): Line => ({ text: "¡Punto!", lang: "es", source: { url: "/voice" }, onUnheard, ...over });
const sound = () => new Response("sound");
const broken = () => new Response("", { status: 502 });

/** The browser's own voice. Returns what it was asked to say. */
function browserVoice(voices = 1) {
  const spoken: SpeechSynthesisUtterance[] = [];
  vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), getVoices: () => new Array<object>(voices).fill({}), speak: (u: SpeechSynthesisUtterance) => spoken.push(u) });
  vi.stubGlobal("SpeechSynthesisUtterance", class {
    lang = "";
    onerror: (() => void) | null = null;
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  });
  return spoken;
}
const fail = (u: SpeechSynthesisUtterance | undefined) => { u?.onerror?.({} as SpeechSynthesisErrorEvent); };

beforeEach(() => {
  vi.useFakeTimers();
  onUnheard.mockClear();
});
afterEach(() => {
  stopSpeaking();
  vi.useRealTimers();
});

it("downloads the line at once, and plays it after the wait", async () => {
  browserVoice();
  const { played } = stubPlayer();
  const calls = mockFetch(sound);
  const done = speak(line({ wait: 900 }));
  expect(calls.map((c) => c.url)).toEqual(["/voice"]);
  await vi.advanceTimersByTimeAsync(899);
  expect(played).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await done;
  expect(played).toHaveLength(1);
});

it("says nothing for empty text", async () => {
  const calls = mockFetch(sound);
  await speak(line({ text: "   " }));
  expect(calls).toHaveLength(0);
});

it.each([
  ["the server can't speak", broken, line()],
  ["there's no server voice", sound, line({ source: undefined })],
])("falls back to the browser's voice when %s", async (_, reply, l) => {
  const spoken = browserVoice();
  const { played } = stubPlayer();
  mockFetch(reply);
  const done = speak(l);
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(played).toEqual([]);
  expect(spoken).toHaveLength(1);
  expect(spoken[0]).toMatchObject({ text: "¡Punto!", lang: "es-US" });
  expect(onUnheard).not.toHaveBeenCalled();
  fail(spoken[0]);
  expect(onUnheard).toHaveBeenCalledOnce();
});

it("falls back when the browser refuses to play the sound", async () => {
  const spoken = browserVoice();
  stubPlayer();
  vi.spyOn(Audio.prototype, "play").mockRejectedValue(new Error("not allowed"));
  mockFetch(sound);
  const done = speak(line());
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(spoken).toHaveLength(1);
});

it.each([
  ["has no voices", () => { browserVoice(0); }],
  ["can't speak at all", () => { vi.stubGlobal("speechSynthesis", undefined); }],
])("reports a line nobody heard when the browser %s", async (_, stub) => {
  stub();
  mockFetch(broken);
  const done = speak(line());
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(onUnheard).toHaveBeenCalledOnce();
});

it("stops a line that's already playing", async () => {
  browserVoice();
  const { played, paused } = stubPlayer();
  mockFetch(sound);
  const done = speak(line());
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(paused).toEqual([]);
  stopSpeaking();
  expect(paused).toEqual(played);
});

it("doesn't report a stopped browser voice as unheard", async () => {
  const spoken = browserVoice();
  const done = speak(line({ source: undefined }));
  await vi.advanceTimersByTimeAsync(0);
  await done;
  stopSpeaking();
  fail(spoken[0]); // browsers report a cancelled line as an error
  expect(onUnheard).not.toHaveBeenCalled();
});

it.each([
  ["held back", "nothing, if stopped", 900, false],
  ["held back", "only the newer line, if there is one", 900, true],
  ["downloading", "nothing, if stopped", 0, false],
  ["downloading", "only the newer line, if there is one", 0, true],
])("while a line is %s, says %s", async (_stage, _what, wait, replaced) => {
  const spoken = browserVoice();
  const { played } = stubPlayer();
  let arrive = () => { /* set below */ };
  mockFetch(({ url }) => (url === "/slow" ? new Promise((ok) => { arrive = () => { ok(sound()); }; }) : sound()));
  const old = speak(line({ wait, source: { url: wait ? "/voice" : "/slow" } }));
  await vi.advanceTimersByTimeAsync(10);
  if (replaced) void speak(line());
  else stopSpeaking();
  arrive();
  await vi.advanceTimersByTimeAsync(2000);
  await old;
  expect(played).toHaveLength(replaced ? 1 : 0);
  expect(spoken).toEqual([]);
  expect(onUnheard).not.toHaveBeenCalled();
});
