// Game sound effects, synthesised with the Web Audio API (no audio files).
// Browsers only allow audio after a user gesture, so unlockAudio() runs on the
// first tap or key press.

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let enabled = true;
let volume = 0.7;
const GAIN = 1.8; // headroom is handled by the compressor

export function configure(on: boolean, vol: number) {
  enabled = on;
  volume = Math.min(1, Math.max(0, vol));
  if (master) master.gain.value = volume * GAIN;
}

export function unlockAudio() {
  try {
    if (!ac) {
      ac = new AudioContext();
      master = ac.createGain();
      master.gain.value = volume * GAIN;
      const comp = ac.createDynamicsCompressor();
      master.connect(comp).connect(ac.destination);
    }
    if (ac.state === "suspended") void ac.resume();
  } catch {
    ac = null;
  }
}

const live = () => (enabled && ac && master && ac.state !== "closed" ? ac : null);

function noise(a: AudioContext): AudioBuffer {
  if (!noiseBuf) {
    const len = a.sampleRate * 2;
    noiseBuf = a.createBuffer(1, len, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

interface ToneOpts {
  type?: OscillatorType;
  vol?: number;
  at?: number; // seconds from now
  attack?: number;
  glide?: number; // end frequency
  filter?: number; // low-pass cutoff
  vibrato?: number; // depth in Hz
}

function tone(freq: number, dur: number, o: ToneOpts = {}) {
  const a = live();
  if (!a || !master) return;
  const t = a.currentTime + (o.at ?? 0);
  const osc = a.createOscillator();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (o.glide) osc.frequency.exponentialRampToValueAtTime(o.glide, t + dur);
  if (o.vibrato) {
    const lfo = a.createOscillator();
    const depth = a.createGain();
    lfo.frequency.value = 6;
    depth.gain.value = o.vibrato;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + dur);
  }
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.2, t + (o.attack ?? 0.005));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let out: AudioNode = osc;
  if (o.filter) {
    const f = a.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = o.filter;
    out = out.connect(f);
  }
  out.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

interface HissOpts {
  at?: number;
  vol?: number;
  type?: BiquadFilterType;
  from?: number;
  to?: number;
  q?: number;
}

function hiss(dur: number, o: HissOpts = {}) {
  const a = live();
  if (!a || !master) return;
  const t = a.currentTime + (o.at ?? 0);
  const src = a.createBufferSource();
  src.buffer = noise(a);
  const f = a.createBiquadFilter();
  f.type = o.type ?? "bandpass";
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.from ?? 1000, t);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.2, t + Math.min(0.02, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

const C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5, G4 = 392, A5 = 880, F5 = 698.46;

function chord(notes: number[], dur: number, at: number, vol = 0.09, vibrato = 0) {
  notes.forEach((f) => { tone(f, dur, { type: "sawtooth", vol, at, attack: 0.02, filter: 2600, vibrato }); });
}

function applause(dur: number, density = 45, at = 0) {
  for (let i = 0; i < dur * density; i++) {
    const when = Math.random() * dur;
    const fade = 1 - (when / dur) * 0.7;
    hiss(0.05, { at: at + when, type: "bandpass", from: 1200 + Math.random() * 3000, q: 1.2, vol: (0.05 + Math.random() * 0.06) * fade });
  }
}

const cymbal = (at = 0, vol = 0.14) => { hiss(1.3, { at, type: "highpass", from: 5000, vol }); };

/* ---------- moments in the game ---------- */

/** One flick of the card shuffle; gets higher as it slows down. */
export const shuffleTick = (i: number) => { tone(900 + i * 70, 0.035, { type: "square", vol: 0.05, filter: 3500 }); };

/** The card lands. Higher values get a bigger sting. */
export function reveal(pts: 1 | 2 | 3) {
  hiss(0.18, { type: "bandpass", from: 2500, to: 600, q: 0.8, vol: 0.12 });
  if (pts === 1) {
    tone(C6, 0.5, { vol: 0.16, at: 0.04 });
    tone(C6 * 1.5, 0.35, { vol: 0.05, at: 0.05 });
  } else if (pts === 2) {
    tone(E5, 0.3, { type: "triangle", vol: 0.18, at: 0.04 });
    tone(A5, 0.5, { type: "triangle", vol: 0.18, at: 0.15 });
  } else {
    [C5, E5, G5, C6].forEach((f, i) => { tone(f, 0.22, { type: "square", vol: 0.07, at: 0.04 + i * 0.07, filter: 3200 }); });
    chord([C5, E5, G5, C6], 0.9, 0.32, 0.06);
    hiss(0.9, { at: 0.32, type: "highpass", from: 7000, vol: 0.06 });
  }
}

/** Timer starts / mic opens. */
export const go = () => { tone(500, 0.14, { type: "triangle", glide: 1000, vol: 0.12, at: 0.35 }); };

/** Countdown tick in the last seconds. */
export const tick = (urgent: boolean) => {
  if (urgent) tone(1500, 0.05, { type: "square", vol: 0.08, filter: 4000 });
  else tone(1100, 0.04, { vol: 0.05 });
};

/** Time's up. */
export function buzz() {
  tone(110, 0.9, { type: "sawtooth", vol: 0.4, filter: 1600 });
  tone(116.5, 0.9, { type: "square", vol: 0.18, filter: 1000 });
}

/** Drum roll while the judge decides. Returns a function that stops it. */
export function drumroll(): () => void {
  const start = performance.now();
  const id = window.setInterval(() => {
    const ramp = Math.min(1, (performance.now() - start) / 5000);
    hiss(0.05, { type: "bandpass", from: 1800, q: 0.7, vol: 0.03 + ramp * 0.12 });
    if (Math.random() < 0.25) tone(95, 0.06, { vol: 0.03 + ramp * 0.06 });
  }, 42);
  return () => { window.clearInterval(id); };
}

/** They earned the card: fanfare and applause, bigger for bigger cards. */
export function pass(pts: 1 | 2 | 3) {
  cymbal(0, 0.12);
  chord([G4, C5, E5], 0.14, 0.02);
  chord([G4, C5, E5], 0.14, 0.2);
  chord([C5, E5, G5, C6], 0.9, 0.38, 0.08, 3);
  if (pts === 3) [G5, C6, G5 * 2, C6 * 2].forEach((f, i) => { tone(f, 0.2, { type: "square", vol: 0.05, at: 0.4 + i * 0.08, filter: 5000 }); });
  applause(pts === 1 ? 1.1 : pts === 2 ? 1.7 : 2.6, 45, 0.3);
}

/** No points: sad trombone. */
export function fail() {
  const notes = [392, 369.99, 349.23];
  notes.forEach((f, i) => { tone(f, 0.36, { type: "sawtooth", vol: 0.16, at: i * 0.38, attack: 0.03, glide: f * 0.97, filter: 1300 }); });
  tone(329.63, 1.1, { type: "sawtooth", vol: 0.16, at: 1.14, attack: 0.03, glide: 311, filter: 1300, vibrato: 9 });
}

/** Players overrule the judge. */
export function gavel() {
  [0, 0.2].forEach((at) => {
    tone(150, 0.2, { glide: 55, vol: 0.32, at });
    hiss(0.05, { at, type: "lowpass", from: 2200, vol: 0.2 });
  });
}

/** One free new word: a whoosh, then the new card lands. */
export function skip(pts: 1 | 2 | 3) {
  hiss(0.32, { type: "bandpass", from: 500, to: 4000, q: 2, vol: 0.18 });
  setTimeout(() => { reveal(pts); }, 220);
}

export const pause = () => { tone(700, 0.14, { type: "triangle", glide: 350, vol: 0.1 }); };
export const resume = () => { tone(350, 0.14, { type: "triangle", glide: 700, vol: 0.1 }); };

/** Mic handed to the other player. */
export function nextTurn() {
  tone(G5, 0.14, { type: "triangle", vol: 0.12 });
  tone(C6, 0.26, { type: "triangle", vol: 0.12, at: 0.12 });
}

/** Round taken back. */
export const undo = () => { tone(900, 0.22, { type: "triangle", glide: 300, vol: 0.12 }); };

/** Someone reached the target score. */
export function victory() {
  [0, 0.14, 0.28].forEach((at) => { chord([C5, E5, G5], 0.11, at, 0.08); });
  chord([F5, A5, C6], 0.45, 0.44, 0.08);
  chord([C5, E5, G5, C6], 1.6, 0.92, 0.09, 4);
  cymbal(0.92, 0.16);
  applause(3.5, 55, 0.9);
}

/** Small tap feedback. */
export const click = () => { tone(1800, 0.025, { type: "square", vol: 0.04, filter: 5000 }); };
