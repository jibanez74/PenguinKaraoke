import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { drawWord, DEFAULT_SETTINGS } from "./game";
import { json, mockFetch, offline } from "./test/fetch";
import { decksLabel, DECKS, refreshWords, TIER_WEIGHT, wordsStore, type Decks, type Lang, type Points } from "./words";

describe("the decks", () => {
  const langs: Lang[] = ["en", "es", "pt"];
  const tiers: Points[] = [1, 2, 3];

  it.each(langs)("%s has words at every value, each listed once, trimmed and short", (lang) => {
    const all = tiers.flatMap((t) => {
      expect(DECKS[lang][t].length).toBeGreaterThan(0);
      return DECKS[lang][t];
    });
    expect(new Set(all.map((w) => w.toLowerCase())).size).toBe(all.length);
    for (const w of all) {
      expect(w).toBe(w.trim());
      expect(w.length).toBeLessThanOrEqual(60);
    }
  });

  it("weights match the Go server's dealer", () => {
    const go = readFileSync(resolve(import.meta.dirname, "../../internal/store/words.go"), "utf8");
    const weights = /tierWeight = map\[int\]int\{([^}]*)\}/.exec(go)?.[1] ?? "";
    expect(Object.fromEntries([...weights.matchAll(/(\d+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]))).toEqual(TIER_WEIGHT);
  });
});

describe("decksLabel", () => {
  it.each([
    [["pt"], "Português only"],
    [["pt", "en"], "English + Português"],
    [["es", "pt", "en"], "All three"],
  ] as [Lang[], string][])("%j reads %s", (langs, label) => {
    expect(decksLabel(langs)).toBe(label);
  });
});

describe("the words to play with", () => {
  const only = (word: string): Decks => ({ en: { 1: [word], 2: [], 3: [] }, es: { 1: [], 2: [], 3: [] }, pt: { 1: [], 2: [], 3: [] } });

  it("come from the server, then from the last copy it sent, and are the built-in ones before that", async () => {
    offline();
    await refreshWords();
    expect(wordsStore.get()).toEqual(DECKS);

    mockFetch(() => json(only("mofongo")));
    await refreshWords();
    expect(drawWord(DEFAULT_SETTINGS, [])?.word).toBe("mofongo");
    expect(JSON.parse(localStorage.getItem("singword.words.v1") ?? "")).toEqual(only("mofongo"));

    offline();
    await refreshWords();
    expect(drawWord(DEFAULT_SETTINGS, [])?.word).toBe("mofongo");
  });

  it.each([
    ["an error", () => json({ error: "the words can't be read right now" }, 500)],
    ["a deck missing", () => json({ en: { 1: ["x"], 2: [], 3: [] } })],
    ["words that aren't text", () => json({ ...only("x"), es: { 1: [1], 2: [], 3: [] } })],
  ])("stay as they were after %s", async (_, reply) => {
    const before = wordsStore.get();
    mockFetch(reply);
    await refreshWords();
    expect(wordsStore.get()).toBe(before);
  });
});
