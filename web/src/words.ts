import decksJson from "./data/decks.json";
import { createPersistentStore } from "./store";

export type Lang = "en" | "es" | "pt";
export type WordLang = Lang | "me";
export type Points = 1 | 2 | 3;

export const LANG_NAME: Record<WordLang, string> = {
  en: "English",
  es: "Español",
  pt: "Português",
  me: "Your words",
};

/** BCP 47 tags so screen readers pronounce each word in its own language. */
export const LANG_TAG: Record<WordLang, string | undefined> = { en: "en", es: "es", pt: "pt-BR", me: undefined };

export function decksLabel(langs: readonly Lang[]): string {
  const picked = (["en", "es", "pt"] as const).filter((l) => langs.includes(l));
  if (picked.length === 3) return "All three";
  const [only] = picked;
  if (picked.length === 1 && only) return `${LANG_NAME[only]} only`;
  return picked.map((l) => LANG_NAME[l]).join(" + ");
}

export const TIER_WEIGHT: Record<Points, number> = { 1: 50, 2: 35, 3: 15 };

export type Decks = Record<Lang, Record<Points, string[]>>;

/** The words a new database starts with, and what this browser plays with until it has seen the server's. */
export const DECKS: Decks = decksJson;

function isDecks(v: unknown): v is Decks {
  const isObject = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null;
  return (
    isObject(v) &&
    ["en", "es", "pt"].every((lang) => {
      const deck = v[lang];
      return isObject(deck) && ["1", "2", "3"].every((pts) => Array.isArray(deck[pts]) && deck[pts].every((w) => typeof w === "string"));
    })
  );
}

/** The database's words as last seen, for playing offline. */
export const wordsStore = createPersistentStore<Decks>("singword.words.v1", DECKS, (d) => (isDecks(d) ? d : DECKS));

/** Fetches the words from the database. Without an answer, the saved ones stay. */
export async function refreshWords(): Promise<void> {
  try {
    const res = await fetch("/api/words");
    if (!res.ok) return;
    const body = (await res.json()) as unknown;
    if (isDecks(body)) wordsStore.set(body);
  } catch {
    /* offline */
  }
}
