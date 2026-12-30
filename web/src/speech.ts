import type { Lang } from "./words";

export interface Line {
  text: string;
  lang: Lang;
  /** Where the judge's own voice comes from. Without it, the browser's voice speaks. */
  source?: { url: string; init?: RequestInit } | undefined;
  /** How long to hold the line back, in ms. It downloads meanwhile. */
  wait?: number;
  /** Called if no voice could say the line, so that it can reach players another way. */
  onUnheard: () => void;
}

/** Lets the fanfare or sad trombone have its moment, and a screen reader give the result. */
export const verdictPause = (pass: boolean) => (pass ? 900 : 1700);

const SPEECH_LANG: Record<Lang, string> = { en: "en-US", es: "es-US", pt: "pt-BR" };
let speech = new AbortController(); // the line being held back, downloaded or spoken

export function stopSpeaking() {
  speech.abort(); // first, so a stopped line isn't taken for one that failed
  try {
    speechSynthesis.cancel();
  } catch {
    /* no speech synthesis */
  }
}

/** Speaks the judge's line: the judge's own voice first, the browser's as a fallback. */
export async function speak({ text, lang, source, wait = 0, onUnheard }: Line): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  const { signal } = (speech = new AbortController());
  browserHasVoices(); // browsers load their voices only once asked
  const [sound] = await Promise.all([source && download(source, signal), new Promise((r) => setTimeout(r, wait))]);
  if (sound && !signal.aborted && (await play(sound, signal))) return;
  speakInBrowser(text, lang, signal, onUnheard);
}

async function download({ url, init }: NonNullable<Line["source"]>, signal: AbortSignal): Promise<Blob | undefined> {
  try {
    const res = await fetch(url, { ...init, signal });
    return res.ok ? await res.blob() : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the sound started playing. */
async function play(sound: Blob, signal: AbortSignal): Promise<boolean> {
  const url = URL.createObjectURL(sound);
  const audio = new Audio(url);
  const release = () => { URL.revokeObjectURL(url); };
  audio.onended = release;
  signal.addEventListener("abort", () => {
    audio.pause();
    release();
  });
  try {
    await audio.play();
    return true;
  } catch {
    release();
    return false;
  }
}

function browserHasVoices(): boolean {
  try {
    return speechSynthesis.getVoices().length > 0;
  } catch {
    return false;
  }
}

function speakInBrowser(text: string, lang: Lang, signal: AbortSignal, onUnheard: () => void) {
  if (signal.aborted) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[lang];
    u.rate = 1.05;
    if (browserHasVoices()) u.onerror = () => { if (!signal.aborted) onUnheard(); };
    else onUnheard();
    speechSynthesis.speak(u); // even with no voices listed: some browsers list them late
  } catch {
    onUnheard();
  }
}
