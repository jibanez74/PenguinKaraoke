import { vi } from "vitest";
import { Recorder } from "../recorder";

export const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

export const onIphone = () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
};

/** A mic that's allowed right away. Returns the mics opened so far: one per permission request. */
export function stubMic() {
  const mics: { readyState: string }[] = [];
  const getUserMedia = () => {
    const mic = { readyState: "live", stop() { this.readyState = "ended"; } };
    mics.push(mic);
    return Promise.resolve({ getAudioTracks: () => [mic], getTracks: () => [mic] });
  };
  vi.spyOn(Recorder, "supported").mockReturnValue(true);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.stubGlobal("MediaRecorder", class {
    static isTypeSupported = () => true;
    state = "inactive";
    mimeType = "audio/mp4";
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["la la la"]) });
      this.onstop?.();
    }
  });
  return mics;
}
