import { describe, expect, it } from "vitest";
import { json, mockFetch } from "../test/fetch";
import { fetchLeaderboard, highlightCards, passRate, ranked, result, type Standing } from "./leaderboard-data";

const player = (name: string, wins: number, points: number, sung = 10, passed = 5): Standing => ({ id: 1, name, games: 10, wins, points, sung, passed, bestStreak: 1 });
const none = { month: { standings: [], highlights: {} }, all: { standings: [], highlights: {} }, recent: [] };

describe("leaderboard", () => {
  it("ranks by wins, then points", () => {
    const order = ranked([player("a", 1, 50), player("b", 3, 10), player("c", 1, 80)]).map((s) => s.name);
    expect(order).toEqual(["b", "c", "a"]);
  });

  it("shows the pass rate as a whole percentage, or a dash with no turns", () => {
    expect(passRate(player("a", 0, 0, 3, 2))).toBe("67%");
    expect(passRate(player("a", 0, 0, 0, 0))).toBe("–");
  });

  it.each([
    ["Ana", 15, 9, "Ana won. Ana 15, Leo 9"],
    [null, 4, 4, "A tie. Ana 4, Leo 4"],
    [null, 0, 0, "Nobody scored. Ana 0, Leo 0"],
  ])("describes a game won by %s, %i to %i", (winner, ana, leo, text) => {
    expect(result({ id: 1, room: "r", ended: 0, winner, scores: [{ name: "Ana", points: ana }, { name: "Leo", points: leo }] })).toBe(text);
  });

  it("writes a card for each highlight there is, in its own language", () => {
    expect(highlightCards({})).toEqual([]);
    const cards = highlightCards({
      song: { song: "Sozinho", artist: "", lang: "pt", times: 1 },
      word: { word: "geladeira", lang: "pt", points: 3, player: "Raissa" },
      streak: { turns: 4, player: "José", ended: new Date(2026, 11, 19).getTime() },
      deck: { lang: "es", percent: 41 },
    });
    expect(cards.map((c) => [c.value, c.detail, c.lang])).toEqual([
      ["Sozinho", "Sung 1 time", "pt-BR"],
      ["geladeira", "3 points for Raissa", "pt-BR"],
      ["4 in a row", "José, Dec 19", undefined],
      ["Español", "41% of the cards drawn", "es"],
    ]);
  });

  it("asks for the month as it is where the player is", async () => {
    const calls = mockFetch(() => json(none));
    await fetchLeaderboard(new Date(2026, 11, 29, 20));
    expect(calls[0]?.url).toBe(`/api/leaderboard?since=${String(new Date(2026, 11, 1).getTime())}`);
  });

  it("refuses an answer it can't read", async () => {
    mockFetch(() => json({ month: {} }));
    await expect(fetchLeaderboard()).rejects.toThrow("unreadable");
  });
});
