import type { Verdict } from "../api";

/** The judge passing a singer who met every rule. */
export const verdict: Verdict = {
  heard: "la la",
  song: "A Song",
  artist: "Someone",
  sang: true,
  full_line: true,
  word_found: true,
  real_song: true,
  lyrics_match: true,
  pass: true,
  say: "Point!",
};
