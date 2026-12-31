import type { Lang, Points, WordLang } from "./words";

export interface Verdict {
  heard: string;
  song: string;
  artist: string;
  sang: boolean;
  full_line: boolean;
  word_found: boolean;
  real_song: boolean;
  lyrics_match: boolean;
  pass: boolean;
  say: string;
}

export interface Health {
  judge: boolean;
  tts: boolean;
  model: string;
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isPoints = (v: unknown): v is Points => v === 1 || v === 2 || v === 3;

function isVerdict(v: unknown): v is Verdict {
  return (
    isObject(v) &&
    ["heard", "song", "artist", "say"].every((k) => typeof v[k] === "string") &&
    ["sang", "full_line", "word_found", "real_song", "lyrics_match", "pass"].every((k) => typeof v[k] === "boolean")
  );
}

function isHealth(v: unknown): v is Health {
  return isObject(v) && typeof v.judge === "boolean" && typeof v.tts === "boolean" && typeof v.model === "string";
}

async function readJson(res: Response): Promise<unknown> {
  return (await res.json()) as unknown;
}

/** The server's {"error": "..."} message, or a generic one. */
export async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await readJson(res);
    if (isObject(body) && typeof body.error === "string") return body.error;
  } catch {
    /* not JSON */
  }
  return `Something went wrong (${String(res.status)})`;
}

async function fail(res: Response): Promise<never> {
  throw new Error(await errorMessage(res));
}

/** A recording as an upload, named so the server can tell its format. */
export function recordingForm(audio: Blob): FormData {
  const ext = audio.type.includes("mp4") ? "m4a" : audio.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("audio", new File([audio], `turn.${ext}`, { type: audio.type }));
  return form;
}

export async function health(): Promise<Health> {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(`health ${String(res.status)}`);
    const body = await readJson(res);
    if (!isHealth(body)) throw new Error("unexpected health response");
    return body;
  } catch {
    return { judge: false, tts: false, model: "" };
  }
}

export async function judge(args: {
  audio: Blob;
  word: string;
  wordLang: WordLang;
  judgeLang: Lang;
  singer: string;
  points: Points;
  signal?: AbortSignal;
}): Promise<Verdict> {
  const form = recordingForm(args.audio);
  form.append("word", args.word);
  form.append("wordLang", args.wordLang === "me" ? "custom" : args.wordLang);
  form.append("judgeLang", args.judgeLang);
  form.append("singer", args.singer);
  form.append("points", String(args.points));
  const res = await fetch("/api/judge", { method: "POST", body: form, signal: args.signal });
  if (!res.ok) await fail(res);
  const body = await readJson(res);
  if (!isVerdict(body)) throw new Error("the judge sent an unreadable verdict");
  return body;
}

export async function rate(words: string[]): Promise<{ word: string; points: Points }[]> {
  const res = await fetch("/api/rate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ words }),
  });
  if (!res.ok) await fail(res);
  const body = await readJson(res);
  if (!isObject(body) || !Array.isArray(body.ratings)) return [];
  return body.ratings.filter((r): r is { word: string; points: Points } => isObject(r) && typeof r.word === "string" && isPoints(r.points));
}

/** The judge's voice for a line, as a `speak` source. */
export const speechSource = (text: string) => ({
  url: "/api/speak",
  init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) },
});
