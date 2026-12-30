import { describe, expect, it } from "vitest";
import { errorMessage, health, judge, rate, recordingForm } from "./api";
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
