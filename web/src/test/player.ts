import { vi } from "vitest";

/** Audio that starts but never ends. Returns the addresses played, and the ones stopped again. */
export function stubPlayer() {
  const played: string[] = [];
  const paused: string[] = [];
  let made = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${String(++made)}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("Audio", class {
    src: string;
    constructor(src: string) {
      this.src = src;
    }
    play() {
      played.push(this.src);
      return Promise.resolve();
    }
    pause() { paused.push(this.src); }
  });
  return { played, paused };
}
