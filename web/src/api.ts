import type { Lang, Points, WordLang } from "./words";

export interface Verdict {
  heard: string;
  sang: boolean;
  word_found: boolean;
  real_song: boolean;
  song: string;
  artist: string;
  pass: boolean;
  say: string;
}

export interface Health {
  judge: boolean;
  tts: boolean;
  model: string;
}

async function fail(res: Response): Promise<never> {
  let msg = `Server error ${res.status}`;
  try {
    const j = await res.json();
    if (j?.error) msg = j.error;
  } catch {
    /* not JSON */
  }
  throw new Error(msg);
}

export async function health(): Promise<Health> {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error();
    return await res.json();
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
  const ext = args.audio.type.includes("mp4") ? "m4a" : args.audio.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("audio", args.audio, `turn.${ext}`);
  form.append("word", args.word);
  form.append("wordLang", args.wordLang === "me" ? "custom" : args.wordLang);
  form.append("judgeLang", args.judgeLang);
  form.append("singer", args.singer);
  form.append("points", String(args.points));
  const res = await fetch("/api/judge", { method: "POST", body: form, signal: args.signal });
  if (!res.ok) await fail(res);
  return res.json();
}

/** Asks the judge how hard each of the players' own words is (1, 2 or 3 points). */
export async function rate(words: string[]): Promise<{ word: string; points: Points }[]> {
  const res = await fetch("/api/rate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ words }),
  });
  if (!res.ok) await fail(res);
  return (await res.json()).ratings ?? [];
}

const SPEECH_LANG: Record<Lang, string> = { en: "en-US", es: "es-US", pt: "pt-BR" };
let current: HTMLAudioElement | null = null;

export function stopSpeaking() {
  current?.pause();
  current = null;
  try {
    speechSynthesis.cancel();
  } catch {
    /* no speech synthesis */
  }
}

/** Speaks the judge's line: server voice first, the browser's own voice as a fallback. */
export async function speak(text: string, lang: Lang, useServer: boolean): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  if (useServer) {
    try {
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error();
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      return;
    } catch {
      /* fall through to the browser voice */
    }
  }
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[lang];
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch {
    /* no voice available; the verdict is still on screen */
  }
}
