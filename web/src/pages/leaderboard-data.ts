// The leaderboard as GET /api/leaderboard sends it (internal/store/leaderboard.go), and how it reads on the page.
import type { IconName } from "../components/Icon";
import { ApiError } from "../multi/api";
import { errorMessage } from "../api";
import { LANG_NAME, LANG_TAG, type Lang } from "../words";

export type Period = "month" | "all";

export interface Standing {
  id: number;
  name: string;
  picture?: string;
  games: number;
  wins: number;
  points: number;
  /** Turns sung, and how many passed. Missed turns aren't counted. */
  sung: number;
  passed: number;
  bestStreak: number;
}

/** Each is missing until something earns it. */
export interface Highlights {
  song?: { song: string; artist: string; lang: Lang; times: number };
  word?: { word: string; lang: Lang; points: number; player: string };
  streak?: { turns: number; player: string; ended: number };
  deck?: { lang: Lang; percent: number };
}

export interface RecentGame {
  id: number;
  room: string;
  ended: number;
  /** Highest first. */
  scores: { name: string; points: number }[];
  /** null when nobody won. */
  winner: string | null;
}

export interface Board {
  standings: Standing[];
  highlights: Highlights;
}

export type LeaderboardData = Record<Period, Board> & { recent: RecentGame[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isBoard = (v: unknown) => isObject(v) && Array.isArray(v.standings) && isObject(v.highlights);
const isLeaderboard = (v: unknown): v is LeaderboardData => isObject(v) && isBoard(v.month) && isBoard(v.all) && Array.isArray(v.recent);

/** `now` decides which month is "this month", where the player is. */
export async function fetchLeaderboard(now = new Date()): Promise<LeaderboardData> {
  const since = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const res = await fetch(`/api/leaderboard?since=${String(since)}`);
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  const body = (await res.json()) as unknown;
  if (!isLeaderboard(body)) throw new Error("The server sent an unreadable leaderboard");
  return body;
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
  if (g.winner) return `${g.winner} won. ${scores}`;
  return g.scores.some((s) => s.points > 0) ? `A tie. ${scores}` : `Nobody scored. ${scores}`;
}

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
export const shortDate = (ms: number) => day.format(new Date(ms));
export const plural = (n: number, word: string) => `${String(n)} ${n === 1 ? word : `${word}s`}`;

export interface HighlightCard {
  icon: IconName;
  label: string;
  value: string;
  detail: string;
  lang?: string;
}

export function highlightCards({ song, word, streak, deck }: Highlights): HighlightCard[] {
  const cards: HighlightCard[] = [];
  if (song) cards.push({ icon: "note", label: "Most sung song", value: song.song, detail: `${song.artist ? `${song.artist}. ` : ""}Sung ${plural(song.times, "time")}`, lang: LANG_TAG[song.lang] });
  if (word) cards.push({ icon: "cards", label: "Hardest word sung", value: word.word, detail: `${plural(word.points, "point")} for ${word.player}`, lang: LANG_TAG[word.lang] });
  if (streak) cards.push({ icon: "trophy", label: "Longest streak", value: `${String(streak.turns)} in a row`, detail: `${streak.player}, ${shortDate(streak.ended)}` });
  if (deck) cards.push({ icon: "globe", label: "Favourite deck", value: LANG_NAME[deck.lang], detail: `${String(deck.percent)}% of the cards drawn`, lang: LANG_TAG[deck.lang] });
  return cards;
}
