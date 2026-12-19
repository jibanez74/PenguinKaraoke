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

/** How often each value comes up when all three are available. */
export const TIER_WEIGHT: Record<Points, number> = { 1: 50, 2: 35, 3: 15 };

// The decks live in data/decks.json so the Go server (which deals cards in
// multiplayer rooms) and the browser share one list.
import decksJson from "./data/decks.json";

export const DECKS: Record<Lang, Record<Points, string[]>> = decksJson;
