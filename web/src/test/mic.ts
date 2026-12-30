import { vi } from "vitest";
import { Recorder } from "../recorder";

export const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

export const onIphone = () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
};

/** A MediaRecorder that hands over its clip when stopped. */
class FakeMediaRecorder {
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
}

/** A mic whose permission prompts stay open until answerPrompts(). `mics` are the ones opened: one per answered prompt. */
export function promptingMic() {
  const mics: { readyState: string }[] = [];
  let prompts: (() => void)[] = [];
  const getUserMedia = () =>
    new Promise((resolve) => {
      prompts.push(() => {
        const mic = { readyState: "live", stop() { this.readyState = "ended"; } };
        mics.push(mic);
        resolve({ getAudioTracks: () => [mic], getTracks: () => [mic] });
      });
    });
  vi.spyOn(Recorder, "supported").mockReturnValue(true);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  return {
    mics,
    recordings: vi.spyOn(FakeMediaRecorder.prototype, "start"),
    answerPrompts: async () => {
      prompts.forEach((yes) => { yes(); });
      prompts = [];
      await new Promise((r) => setTimeout(r));
    },
  };
}

/** A mic that's allowed right away. Returns the mics opened so far: one per permission request. */
export function stubMic() {
  const { mics, answerPrompts } = promptingMic();
  const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (constraints) => {
    const stream = ask(constraints);
    void answerPrompts();
    return stream;
  };
  return mics;
}
