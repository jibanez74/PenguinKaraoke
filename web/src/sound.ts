let ac: AudioContext | null = null;
export let soundOn = true;
export const setSound = (on: boolean) => {
  soundOn = on;
};

/** Call from a click handler so browsers allow audio later. */
export function unlockAudio() {
  try {
    ac ??= new AudioContext();
    if (ac.state === "suspended") void ac.resume();
  } catch {
    ac = null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType = "sine", vol = 0.18, at = 0) {
  if (!soundOn || !ac) return;
  try {
    const t = ac.currentTime + at;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  } catch {
    /* audio is optional */
  }
}

export const tick = () => tone(1200, 0.06, "square", 0.08);
export const flip = () => tone(520, 0.08, "triangle", 0.12);
export const buzz = () => {
  tone(150, 0.8, "sawtooth", 0.22);
  tone(155, 0.8, "sawtooth", 0.18);
};
export const ding = () => {
  tone(880, 0.25, "sine", 0.2);
  tone(1320, 0.45, "sine", 0.18, 0.12);
};
