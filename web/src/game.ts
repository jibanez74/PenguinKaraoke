import { createPersistentStore } from "./store";
import { POINTS, TIER_WEIGHT, wordsStore, type Lang, type Points, type WordLang } from "./words";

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
  /** Each player's own decks for their turns; null means the shared decks above. */
  playerLangs: [Lang[] | null, Lang[] | null];
  /** Point values for the players' own words, keyed by lowercase word. */
  customPoints: Record<string, Points>;
}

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
  /** The last round is scored, but its turn isn't over: its verdict, or the win, is on screen. */
  open: boolean;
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
  playerLangs: [null, null],
  customPoints: {},
};

export const EMPTY_GAME: Saved = { scores: [0, 0], turn: 0, hist: [], used: [], open: false };

/** Who has won, once the last round is scored. */
export const winnerOf = (g: Saved, target: number): Player | null => (g.open && target > 0 && g.scores[g.turn] >= target ? g.turn : null);

/** Ends the open turn, unless another tab already has. */
export const nextTurn = (g: Saved): Saved => (g.open ? { ...g, turn: other(g.turn), open: false } : g);

/** Saved in the browser. Keys unchanged since the first version, so old saves still load. */
export const settingsStore = createPersistentStore("singword.settings.v1", DEFAULT_SETTINGS);

export const gameStore = createPersistentStore("singword.game.v1", EMPTY_GAME, (g) => ({
  ...g,
  hist: g.hist.map((r, i) => (r.id ? r : { ...r, id: `old-${String(g.hist.length - i)}` })),
}));

let roundSeq = 0;
export const newRoundId = () => `${Date.now().toString(36)}-${String(roundSeq++)}`;

/** A random item; the caller guarantees the list isn't empty. */
function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  if (item === undefined) throw new Error("pick() from an empty list");
  return item;
}

export const langsFor = (s: Settings, p: Player): Lang[] => {
  const own = (s.playerLangs as Settings["playerLangs"] | undefined)?.[p];
  return own?.length ? own : s.langs;
};

export const playerName = (s: Settings, i: Player) => s.names[i].trim() || `Player ${String(i + 1)}`;

/** The words in what a player typed, separated by commas or new lines. */
export const splitWords = (text: string): string[] =>
  text
    .split(/[\n,]+/)
    .map((w) => w.trim())
    .filter((w) => w && w.length <= 60);

/** The players' own words, as saved. */
export const customWords = (text: string): string[] => splitWords(text).slice(0, 500);

export const roundPoints = (r: Round): number => r.pts ?? 1;

/** Value of one of the players' own words; unrated words count as medium. */
export const customValue = (s: Settings, w: string): Points => s.customPoints[w.toLowerCase()] ?? 2;

interface Card { word: string; lang: WordLang; pts: Points }

/** The cards to draw from. Never empty while there is any word at all: with nothing in the decks picked, it's English, then the rest. */
function pool(s: Settings, langs: readonly Lang[] = s.langs): Card[] {
  const p: Card[] = [];
  const decks = wordsStore.get();
  const add = (from: readonly Lang[]) => { from.forEach((l) => { POINTS.forEach((pts) => { decks[l][pts].forEach((word) => p.push({ word, lang: l, pts })); }); }); };
  add(langs);
  customWords(s.custom).forEach((word) => p.push({ word, lang: "me", pts: customValue(s, word) }));
  if (!p.length) add(["en"]);
  if (!p.length) add(["es", "pt"]);
  const seen = new Set<string>();
  return p.filter((c) => {
    const k = `${c.lang}:${c.word.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function sampleWords(s: Settings, n: number, langs?: readonly Lang[]): string[] {
  const p = pool(s, langs);
  return Array.from({ length: Math.min(n, p.length) }, () => pick(p).word);
}

const key = (c: Card) => `${c.lang}:${c.word}`;

/**
 * Weighted by value (hard cards are rarer). Cards are used up by group, one deck's cards of one value, and a
 * group starts again once all of it has been used: the same rule as rooms (internal/store/words.go).
 * Null when there are no words anywhere.
 */
export function drawWord(s: Settings, used: string[], current = "", langs?: readonly Lang[]): (Card & { used: string[] }) | null {
  const all = pool(s, langs);
  if (!all.length) return null;
  const others = all.filter((c) => c.word !== current);
  const p = others.length ? others : all;
  const tiers = POINTS.filter((t) => p.some((c) => c.pts === t));
  let roll = Math.random() * tiers.reduce((sum, t) => sum + TIER_WEIGHT[t], 0);
  const tier = tiers.find((t) => (roll -= TIER_WEIGHT[t]) < 0) ?? tiers[tiers.length - 1];
  const { lang } = pick(p.filter((c) => c.pts === tier)); // so a bigger deck comes up more
  const inGroup = (c: Card) => c.pts === tier && c.lang === lang;
  const group = p.filter(inGroup);
  const left = group.filter((c) => !used.includes(key(c)));
  if (left.length) {
    const card = pick(left);
    return { ...card, used: [...used, key(card)] };
  }
  const again = new Set(all.filter(inGroup).map(key));
  const card = pick(group);
  return { ...card, used: [...used.filter((k) => !again.has(k)), key(card)] };
}
