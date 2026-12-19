import { DECKS, type Lang, type WordLang } from "./words";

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
}

export interface Round {
  p: number;
  w: string;
  l: WordLang;
  ok: boolean;
  by: "judge" | "players";
  song?: string;
  artist?: string;
}

export interface Saved {
  scores: [number, number];
  turn: number;
  hist: Round[];
  used: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  names: ["Player 1", "Player 2"],
  langs: ["en"],
  secs: 60,
  target: 10,
  custom: "",
  sound: true,
  aiJudge: true,
  judgeLang: "en",
  voice: true,
};

export const EMPTY_GAME: Saved = { scores: [0, 0], turn: 0, hist: [], used: [] };

const SETTINGS_KEY = "singword.settings.v1";
const GAME_KEY = "singword.game.v1";

function load<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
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
export const saveSettings = (s: Settings) => store(SETTINGS_KEY, s);
export const loadGame = () => load(GAME_KEY, EMPTY_GAME);
export const saveGame = (g: Saved) => store(GAME_KEY, g);

export const playerName = (s: Settings, i: number) => s.names[i]?.trim() || `Player ${i + 1}`;

export function customWords(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((w) => w.trim())
    .filter((w) => w && w.length <= 60)
    .slice(0, 500);
}

function pool(s: Settings): [string, WordLang][] {
  const p: [string, WordLang][] = [];
  s.langs.forEach((l) => DECKS[l].forEach((w) => p.push([w, l])));
  customWords(s.custom).forEach((w) => p.push([w, "me"]));
  if (!p.length) DECKS.en.forEach((w) => p.push([w, "en"]));
  const seen = new Set<string>();
  return p.filter(([w, l]) => {
    const k = `${l}:${w.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Draws a word that hasn't come up yet this game; reshuffles when the deck runs out. */
export function drawWord(s: Settings, used: string[], current = ""): { word: string; lang: WordLang; used: string[] } {
  const p = pool(s);
  let left = p.filter(([w, l]) => !used.includes(`${l}:${w}`) && w !== current);
  let nextUsed = used;
  if (!left.length) {
    nextUsed = [];
    left = p.filter(([w]) => w !== current);
    if (!left.length) left = p;
  }
  const [word, lang] = left[Math.floor(Math.random() * left.length)];
  return { word, lang, used: [...nextUsed, `${lang}:${word}`] };
}
