import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { decksLabel, DECKS, TIER_WEIGHT, type Lang, type Points } from "./words";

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
    const go = readFileSync(resolve(import.meta.dirname, "../../internal/rooms/deck.go"), "utf8");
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
