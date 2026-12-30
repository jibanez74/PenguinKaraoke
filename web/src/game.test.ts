import { describe, expect, it, vi } from "vitest";
import { customValue, customWords, DEFAULT_SETTINGS, drawWord as drawOrNull, EMPTY_GAME, langsFor, nextTurn, other, playerName, roundPoints, sampleWords, type Saved, type Settings } from "./game";
import { DECKS, wordsStore, type Decks, type Lang } from "./words";

const settings = (s: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...s });

/** A card, for the tests where there are words. */
function drawWord(...args: Parameters<typeof drawOrNull>) {
  const card = drawOrNull(...args);
  if (!card) throw new Error("no words");
  return card;
}

/** A repeatable Math.random, so statistics don't flake. */
function seedRandom(seed = 42) {
  let x = seed;
  vi.spyOn(Math, "random").mockImplementation(() => {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    return x / 2 ** 31;
  });
}

describe("players", () => {
  it("takes turns and falls back to a numbered name", () => {
    expect(other(0)).toBe(1);
    expect(other(1)).toBe(0);
    expect(playerName(settings({ names: ["  ", "Raissa"] }), 0)).toBe("Player 1");
    expect(playerName(settings({ names: ["José", "Raissa"] }), 1)).toBe("Raissa");
  });

  it("uses a player's own decks, or the shared ones", () => {
    const s = settings({ langs: ["en"], playerLangs: [null, ["pt"]] });
    expect(langsFor(s, 0)).toEqual(["en"]);
    expect(langsFor(s, 1)).toEqual(["pt"]);
    expect(langsFor(settings({ playerLangs: [[], null] }), 0)).toEqual(["en"]);
  });
});

it("ends a turn only once, even with the game open in two tabs", () => {
  const game: Saved = { ...EMPTY_GAME, open: true };
  expect(nextTurn(game)).toMatchObject({ turn: 1, open: false });
  expect(nextTurn(nextTurn(game))).toEqual(nextTurn(game));
});

describe("your own words", () => {
  it("splits on commas and new lines, trims, and drops blanks and long words", () => {
    expect(customWords(" mofongo, coquí\n\n,  sol ,")).toEqual(["mofongo", "coquí", "sol"]);
    expect(customWords("x".repeat(61))).toEqual([]);
    expect(customWords(Array.from({ length: 600 }, (_, i) => `w${String(i)}`).join(","))).toHaveLength(500);
  });

  it("are worth what the judge rated them, or 2", () => {
    const s = settings({ customPoints: { mofongo: 3 } });
    expect(customValue(s, "Mofongo")).toBe(3);
    expect(customValue(s, "coquí")).toBe(2);
  });

  it("counts old rounds without a value as 1 point", () => {
    expect(roundPoints({ p: 0, w: "love", l: "en", ok: true, by: "judge" })).toBe(1);
    expect(roundPoints({ p: 0, w: "love", l: "en", ok: true, by: "judge", pts: 3 })).toBe(3);
  });
});

describe("drawWord", () => {
  it("deals every card once before reshuffling, never the same word twice in a row", () => {
    const s = settings({ langs: [], custom: "uno, dos, tres" });
    let used: string[] = [];
    const words: string[] = [];
    for (let i = 0; i < 3; i++) {
      const card = drawWord(s, used, words.at(-1));
      used = card.used;
      words.push(card.word);
      expect(card.lang).toBe("me");
    }
    expect(new Set(words).size).toBe(3);
    const fourth = drawWord(s, used, words.at(-1));
    expect(fourth.word).not.toBe(words.at(-1));
    expect(fourth.used).toHaveLength(1);
  });

  it("deals from the decks asked for, plus your own words", () => {
    const s = settings({ langs: ["en"], custom: "mofongo", customPoints: { mofongo: 3 } });
    const pt = new Set(Object.values(DECKS.pt).flat());
    for (let i = 0; i < 30; i++) {
      const card = drawWord(s, [], "", ["pt"]);
      expect(card.lang === "me" || (card.lang === "pt" && pt.has(card.word))).toBe(true);
    }
    const mine = drawWord(settings({ langs: [], custom: "mofongo", customPoints: { mofongo: 3 } }), []);
    expect(mine).toMatchObject({ word: "mofongo", lang: "me", pts: 3 });
  });

  it("starts a value's cards again without forgetting which others were used", () => {
    const s = settings({ langs: [], custom: "uno, dos, tres", customPoints: { uno: 1, dos: 1, tres: 3 } });
    vi.spyOn(Math, "random").mockReturnValue(0); // always a 1-point card
    const first = drawWord(s, ["me:tres"]);
    const second = drawWord(s, first.used);
    expect([first.word, second.word].sort()).toEqual(["dos", "uno"]);
    expect(second.used).toHaveLength(3);
    const third = drawWord(s, second.used);
    expect(third.pts).toBe(1);
    expect(third.used).toEqual(["me:tres", `me:${third.word}`]);
  });

  it("falls back to English when no deck is picked", () => {
    expect(drawWord(settings({ langs: [], custom: "" }), []).lang).toBe("en");
  });

  it("falls back to the database's words, not the built-in ones", () => {
    const deck = (...words: string[]) => ({ 1: words, 2: [], 3: [] });
    const none = settings({ langs: [], custom: "" });
    const before = wordsStore.get();
    const draws = (decks: Decks, langs: Lang[] = []) => {
      wordsStore.set(decks);
      return drawOrNull(none, [], "", langs)?.word;
    };
    try {
      expect(draws({ en: deck("mofongo"), es: deck("sol"), pt: deck() })).toBe("mofongo");
      expect(draws({ en: deck("mofongo"), es: deck("sol"), pt: deck() }, ["pt"])).toBe("mofongo"); // that deck is empty
      expect(draws({ en: deck(), es: deck("sol"), pt: deck() }, ["en"])).toBe("sol");
      expect(draws({ en: deck(), es: deck(), pt: deck() }, ["en"])).toBeUndefined();
      expect(sampleWords(none, 12)).toEqual([]);
      expect(drawOrNull(settings({ custom: "uno" }), [])?.word).toBe("uno");
    } finally {
      wordsStore.set(before);
    }
  });

  it("weights fresh draws by value: about half 1s, a third 2s, 15% 3s", () => {
    seedRandom();
    const s = settings({ langs: ["en", "es", "pt"] });
    const counts = { 1: 0, 2: 0, 3: 0 };
    for (let i = 0; i < 3000; i++) counts[drawWord(s, []).pts]++;
    expect(counts[1] / 3000).toBeCloseTo(0.5, 1);
    expect(counts[2] / 3000).toBeCloseTo(0.35, 1);
    expect(counts[3] / 3000).toBeCloseTo(0.15, 1);
  });

  it("samples words for the shuffle animation", () => {
    expect(sampleWords(settings({ langs: [], custom: "a, b" }), 10)).toHaveLength(2);
    expect(sampleWords(settings(), 12)).toHaveLength(12);
  });
});
