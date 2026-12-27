import type { IconName } from "../components/Icon";

export type Period = "month" | "all";

export interface Standing {
  login: string;
  name: string;
  games: number;
  wins: number;
  points: number;
  /** Turns sung, and how many the judge passed. */
  sung: number;
  passed: number;
  bestStreak: number;
}

export interface Highlight {
  icon: IconName;
  label: string;
  value: string;
  detail: string;
  lang?: string;
}

export interface RecentGame {
  id: string;
  room: string;
  date: string;
  /** Highest first. */
  scores: { name: string; points: number }[];
  /** null when the game ended in a tie. */
  winner: string | null;
}

export interface Board {
  standings: Standing[];
  highlights: Highlight[];
}

/** Most wins first; points break ties. */
export function ranked(standings: readonly Standing[]): Standing[] {
  return [...standings].sort((a, b) => b.wins - a.wins || b.points - a.points);
}

export function passRate(s: Standing): string {
  return s.sung ? `${String(Math.round((s.passed / s.sung) * 100))}%` : "–";
}

export function result(g: RecentGame): string {
  const scores = g.scores.map((s) => `${s.name} ${String(s.points)}`).join(", ");
  return g.winner ? `${g.winner} won. ${scores}` : `A tie. ${scores}`;
}

// Sample numbers until finished games are saved; the page only depends on these types.
export const BOARDS: Record<Period, Board> = {
  month: {
    standings: [
      { login: "raissa", name: "Raissa", games: 14, wins: 7, points: 168, sung: 96, passed: 81, bestStreak: 9 },
      { login: "jose", name: "José", games: 14, wins: 5, points: 151, sung: 97, passed: 74, bestStreak: 6 },
      { login: "ana", name: "Ana", games: 9, wins: 2, points: 88, sung: 58, passed: 43, bestStreak: 5 },
      { login: "leo", name: "Leo", games: 8, wins: 0, points: 61, sung: 51, passed: 33, bestStreak: 3 },
      { login: "marcos", name: "Marcos", games: 4, wins: 0, points: 27, sung: 24, passed: 15, bestStreak: 2 },
    ],
    highlights: [
      { icon: "note", label: "Most sung song", value: "Garota de Ipanema", detail: "Sung 6 times this month", lang: "pt" },
      { icon: "cards", label: "Hardest word sung", value: "paraquedas", detail: "3 points for Raissa", lang: "pt" },
      { icon: "trophy", label: "Longest streak", value: "9 in a row", detail: "Raissa, on December 19" },
      { icon: "globe", label: "Favourite deck", value: "Español", detail: "41% of the cards drawn" },
    ],
  },
  all: {
    standings: [
      { login: "raissa", name: "Raissa", games: 42, wins: 19, points: 512, sung: 288, passed: 236, bestStreak: 11 },
      { login: "jose", name: "José", games: 42, wins: 17, points: 497, sung: 291, passed: 228, bestStreak: 9 },
      { login: "ana", name: "Ana", games: 21, wins: 4, points: 203, sung: 134, passed: 97, bestStreak: 6 },
      { login: "leo", name: "Leo", games: 17, wins: 2, points: 140, sung: 108, passed: 71, bestStreak: 4 },
      { login: "marcos", name: "Marcos", games: 9, wins: 0, points: 58, sung: 52, passed: 31, bestStreak: 3 },
      { login: "bea", name: "Bea", games: 6, wins: 0, points: 39, sung: 35, passed: 22, bestStreak: 3 },
    ],
    highlights: [
      { icon: "note", label: "Most sung song", value: "Despacito", detail: "Sung 14 times", lang: "es" },
      { icon: "cards", label: "Hardest word sung", value: "refrigerator", detail: "3 points for José", lang: "en" },
      { icon: "trophy", label: "Longest streak", value: "11 in a row", detail: "Raissa, in October" },
      { icon: "globe", label: "Favourite deck", value: "Português", detail: "38% of the cards drawn" },
    ],
  },
};

export const RECENT_GAMES: RecentGame[] = [
  { id: "g31", room: "Friday karaoke", date: "2026-12-26", winner: "Raissa", scores: [{ name: "Raissa", points: 15 }, { name: "José", points: 13 }, { name: "Ana", points: 9 }] },
  { id: "g30", room: "Christmas Eve", date: "2026-12-24", winner: "José", scores: [{ name: "José", points: 20 }, { name: "Raissa", points: 18 }, { name: "Leo", points: 11 }, { name: "Marcos", points: 7 }] },
  { id: "g29", room: "Sunday rematch", date: "2026-12-20", winner: null, scores: [{ name: "Raissa", points: 12 }, { name: "José", points: 12 }] },
  { id: "g28", room: "Friday karaoke", date: "2026-12-19", winner: "Raissa", scores: [{ name: "Raissa", points: 15 }, { name: "Ana", points: 14 }, { name: "José", points: 10 }] },
];
