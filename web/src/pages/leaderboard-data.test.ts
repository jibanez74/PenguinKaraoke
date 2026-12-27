import { describe, expect, it } from "vitest";
import { BOARDS, passRate, ranked, RECENT_GAMES, result, type Standing } from "./leaderboard-data";

const player = (name: string, wins: number, points: number, sung = 10, passed = 5): Standing => ({ login: name, name, games: 10, wins, points, sung, passed, bestStreak: 1 });

describe("leaderboard", () => {
  it("ranks by wins, then points", () => {
    const order = ranked([player("a", 1, 50), player("b", 3, 10), player("c", 1, 80)]).map((s) => s.name);
    expect(order).toEqual(["b", "c", "a"]);
  });

  it("shows the pass rate as a whole percentage, or a dash with no turns", () => {
    expect(passRate(player("a", 0, 0, 3, 2))).toBe("67%");
    expect(passRate(player("a", 0, 0, 0, 0))).toBe("–");
  });

  it("describes wins and ties", () => {
    expect(result({ id: "1", room: "r", date: "2026-12-01", winner: "Ana", scores: [{ name: "Ana", points: 15 }, { name: "Leo", points: 9 }] })).toBe("Ana won. Ana 15, Leo 9");
    expect(result({ id: "2", room: "r", date: "2026-12-01", winner: null, scores: [{ name: "Ana", points: 4 }, { name: "Leo", points: 4 }] })).toBe("A tie. Ana 4, Leo 4");
  });

  it("has sample data that adds up", () => {
    for (const board of Object.values(BOARDS)) {
      expect(board.standings.length).toBeGreaterThanOrEqual(3);
      for (const s of board.standings) {
        expect(s.wins).toBeLessThanOrEqual(s.games);
        expect(s.passed).toBeLessThanOrEqual(s.sung);
      }
    }
    for (const g of RECENT_GAMES) expect(g.winner ?? g.scores[0]?.name).toBe(g.scores[0]?.name);
  });
});
