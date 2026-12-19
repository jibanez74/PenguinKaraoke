import { DECKS, TIER_WEIGHT, type Lang, type Points, type WordLang } from "./words";

export interface Settings {
  names: [string, string];
  langs: Lang[];
  secs: number;
  target: number; // 0 = no limit
  custom: string;
  sound: boolean;
  aiJudge: boolean;
  judgeLang: Lang;
  voice: boolean;
  volume: number; // sound effects, 0 to 1
  /** Point values for the players' own words, keyed by lowercase word. */
  customPoints: Record<string, Points>;
}

/** The two players, by seat. */
export type Player = 0 | 1;
export const PLAYERS: readonly Player[] = [0, 1];
export const other = (p: Player): Player => (p === 0 ? 1 : 0);

export interface Round {
  /** Unique per round; missing on rounds saved before ids existed. */
  id?: string;
  p: Player;
  w: string;
  l: WordLang;
  ok: boolean;
  pts?: Points; // missing on rounds saved before cards had values: worth 1
  by: "judge" | "players";
  song?: string;
  artist?: string;
}

export interface Saved {
  scores: [number, number];
  turn: Player;
  hist: Round[];
  used: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  names: ["Player 1", "Player 2"],
  langs: ["en"],
  secs: 60,
  target: 15,
  custom: "",
  sound: true,
  aiJudge: true,
  judgeLang: "en",
  voice: true,
  volume: 0.7,
  customPoints: {},
};

export const EMPTY_GAME: Saved = { scores: [0, 0], turn: 0, hist: [], used: [] };

const SETTINGS_KEY = "singword.settings.v1";
const GAME_KEY = "singword.game.v1";

function load<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    const saved = raw ? (JSON.parse(raw) as unknown) : null;
    // Saved data comes from an older version or another tab: keep only an object.
    return typeof saved === "object" && saved !== null ? { ...fallback, ...(saved as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or storage full: the game still works */
  }
}

export const loadSettings = () => load(SETTINGS_KEY, DEFAULT_SETTINGS);
export const saveSettings = (s: Settings) => { store(SETTINGS_KEY, s); };
export const loadGame = (): Saved => {
  const g = load(GAME_KEY, EMPTY_GAME);
  // Give rounds saved before ids existed a stable id.
  return { ...g, hist: g.hist.map((r, i) => (r.id ? r : { ...r, id: `old-${String(g.hist.length - i)}` })) };
};

let roundSeq = 0;
export const newRoundId = () => `${Date.now().toString(36)}-${String(roundSeq++)}`;

/** A random item; the caller guarantees the list isn't empty. */
function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  if (item === undefined) throw new Error("pick() from an empty list");
  return item;
}
export const saveGame = (g: Saved) => { store(GAME_KEY, g); };

export const playerName = (s: Settings, i: Player) => s.names[i].trim() || `Player ${String(i + 1)}`;

export function customWords(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((w) => w.trim())
    .filter((w) => w && w.length <= 60)
    .slice(0, 500);
}

export const roundPoints = (r: Round): number => r.pts ?? 1;

/** Value of one of the players' own words; unrated words count as medium. */
export const customValue = (s: Settings, w: string): Points => s.customPoints[w.toLowerCase()] ?? 2;

interface Card { word: string; lang: WordLang; pts: Points }

function pool(s: Settings): Card[] {
  const p: Card[] = [];
  s.langs.forEach((l) => { ([1, 2, 3] as Points[]).forEach((pts) => { DECKS[l][pts].forEach((word) => p.push({ word, lang: l, pts })); }); });
  customWords(s.custom).forEach((word) => p.push({ word, lang: "me", pts: customValue(s, word) }));
  if (!p.length) ([1, 2, 3] as Points[]).forEach((pts) => { DECKS.en[pts].forEach((word) => p.push({ word, lang: "en", pts })); });
  const seen = new Set<string>();
  return p.filter((c) => {
    const k = `${c.lang}:${c.word.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A few random words from the active decks, for the card-shuffle animation. */
export function sampleWords(s: Settings, n: number): string[] {
  const p = pool(s);
  return Array.from({ length: Math.min(n, p.length) }, () => pick(p).word);
}

const key = (c: Card) => `${c.lang}:${c.word}`;

/**
 * Draws a card that hasn't come up yet this game: first a value (1, 2 or 3,
 * weighted so hard cards are rarer), then a word of that value.
 * Reshuffles the whole deck once every word has been used.
 */
export function drawWord(s: Settings, used: string[], current = ""): Card & { used: string[] } {
  const p = pool(s);
  let nextUsed = used;
  let left = p.filter((c) => !used.includes(key(c)) && c.word !== current);
  if (!left.length) {
    nextUsed = [];
    left = p.filter((c) => c.word !== current);
    if (!left.length) left = p;
  }
  const tiers = ([1, 2, 3] as Points[]).filter((t) => left.some((c) => c.pts === t));
  let roll = Math.random() * tiers.reduce((sum, t) => sum + TIER_WEIGHT[t], 0);
  const tier = tiers.find((t) => (roll -= TIER_WEIGHT[t]) < 0) ?? tiers[tiers.length - 1];
  const options = left.filter((c) => c.pts === tier);
  const card = pick(options);
  return { ...card, used: [...nextUsed, key(card)] };
}
