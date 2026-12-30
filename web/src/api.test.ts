import { describe, expect, it, vi } from "vitest";
import { errorMessage, health, judge, rate, recordingForm, speak, stopSpeaking } from "./api";
import { json, mockFetch, offline } from "./test/fetch";

const verdict = { heard: "la la", sang: true, word_found: true, real_song: true, song: "A Song", artist: "Someone", pass: true, say: "Point!" };

describe("health", () => {
  it("reads the server's answer", async () => {
    mockFetch(() => json({ judge: true, tts: false, model: "m" }));
    expect(await health()).toEqual({ judge: true, tts: false, model: "m" });
  });

  it.each([
    ["an error status", () => json({}, 500)],
    ["an unexpected shape", () => json({ judge: "yes" })],
  ])("treats %s as no judge", async (_, reply) => {
    mockFetch(reply);
    expect(await health()).toEqual({ judge: false, tts: false, model: "" });
  });

  it("treats no connection as no judge", async () => {
    offline();
    expect((await health()).judge).toBe(false);
  });
});

describe("judge", () => {
  const args = { audio: new Blob(["la"], { type: "audio/mp4" }), word: "mofongo", wordLang: "me" as const, judgeLang: "es" as const, singer: "José", points: 3 as const };

  it("uploads the clip with the card and reads the verdict", async () => {
    const calls = mockFetch(() => json(verdict));
    expect(await judge(args)).toEqual(verdict);
    const [call] = calls;
    const form = call?.init.body as FormData;
    expect(call?.url).toBe("/api/judge");
    expect((form.get("audio") as File).name).toBe("turn.m4a");
    expect(Object.fromEntries(["word", "wordLang", "judgeLang", "singer", "points"].map((k) => [k, form.get(k)]))).toEqual({ word: "mofongo", wordLang: "custom", judgeLang: "es", singer: "José", points: "3" });
  });

  it("passes on the server's error, and rejects an unreadable verdict", async () => {
    mockFetch(() => json({ error: "the judge is busy" }, 502));
    await expect(judge(args)).rejects.toThrow("the judge is busy");
    mockFetch(() => json({ pass: true }));
    await expect(judge(args)).rejects.toThrow("unreadable");
  });
});

it("rate keeps only well-formed ratings", async () => {
  mockFetch(() => json({ ratings: [{ word: "sol", points: 1 }, { word: "luna", points: 7 }, { points: 2 }] }));
  expect(await rate(["sol", "luna"])).toEqual([{ word: "sol", points: 1 }]);
  mockFetch(() => json({ nope: true }));
  expect(await rate(["sol"])).toEqual([]);
});

it("errorMessage prefers the server's message", async () => {
  expect(await errorMessage(json({ error: "room is full" }, 409))).toBe("room is full");
  expect(await errorMessage(new Response("<html>", { status: 502 }))).toBe("Something went wrong (502)");
});

it.each([
  ["audio/webm;codecs=opus", "turn.webm"],
  ["audio/mp4", "turn.m4a"],
  ["audio/ogg", "turn.ogg"],
])("recordingForm names %s uploads %s", (type, name) => {
  expect((recordingForm(new Blob(["x"], { type })).get("audio") as File).name).toBe(name);
});

describe("speak", () => {
  /** The browser's own voice. Returns what it was asked to say. */
  const browserVoice = () => {
    const spoken: SpeechSynthesisUtterance[] = [];
    vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak: (u: SpeechSynthesisUtterance) => spoken.push(u) });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      lang = "";
      rate = 1;
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    });
    return spoken;
  };

  it("falls back to the browser's voice when the server can't speak", async () => {
    mockFetch(() => json({ error: "no key" }, 502));
    const spoken = browserVoice();
    await speak("¡Punto!", "es", true);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ text: "¡Punto!", lang: "es-US" });
  });

  /** Audio that never ends. Returns the addresses played, and the ones stopped again. */
  const player = () => {
    const played: string[] = [];
    const paused: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => (blob as Blob).type);
    vi.stubGlobal("Audio", class {
      src: string;
      constructor(src: string) {
        this.src = src;
      }
      play() {
        played.push(this.src);
        return Promise.resolve();
      }
      pause() { paused.push(this.src); }
    });
    return { played, paused };
  };
  const line = (init: RequestInit) => ({ ok: true, blob: () => Promise.resolve({ type: (JSON.parse(init.body as string) as { text: string }).text }) }) as Response;

  it("stops a line that's already playing", async () => {
    browserVoice();
    const { played, paused } = player();
    mockFetch(({ init }) => line(init));
    await speak("Point!", "en", true);
    expect([played, paused]).toEqual([["Point!"], []]);
    stopSpeaking();
    expect(paused).toEqual(["Point!"]);
  });

  it.each([
    ["nothing, if stopped", () => { stopSpeaking(); }, []],
    ["only the newer line, if there is one", () => speak("New", "en", true), ["New"]],
  ])("while a line downloads, says %s", async (_, interrupt, heard) => {
    const spoken = browserVoice();
    const { played } = player();
    let arrive = () => { /* set below */ };
    mockFetch(({ init }) => {
      const speech = line(init);
      return (init.body as string).includes("Old") ? new Promise((ok) => { arrive = () => { ok(speech); }; }) : speech;
    });
    const old = speak("Old", "en", true);
    await interrupt();
    arrive();
    await old;
    expect(played).toEqual(heard);
    expect(spoken).toEqual([]);
  });

  it("says nothing for empty text", async () => {
    const calls = mockFetch(() => json({}));
    await speak("   ", "en", true);
    expect(calls).toHaveLength(0);
  });
});
