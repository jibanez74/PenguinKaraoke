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

// Shared with the Go server, which deals the cards in rooms.
import decksJson from "./data/decks.json";

export const DECKS: Record<Lang, Record<Points, string[]>> = decksJson;
