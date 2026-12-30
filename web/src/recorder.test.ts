import { beforeEach, describe, expect, it, vi } from "vitest";
import { Recorder } from "./recorder";
import { IPHONE } from "./test/mic";

let mics: { readyState: string; stop: () => void }[] = [];
let allow: (() => void)[] = [];
let recordings = 0;

const answerPrompts = async () => {
  allow.forEach((yes) => { yes(); });
  allow = [];
  await new Promise((r) => setTimeout(r));
};

beforeEach(() => {
  mics = [];
  allow = [];
  recordings = 0;
  const getUserMedia = () =>
    new Promise((resolve) => {
      allow.push(() => {
        const mic = { readyState: "live", stop() { this.readyState = "ended"; } };
        mics.push(mic);
        resolve({ getAudioTracks: () => [mic], getTracks: () => [mic] });
      });
    });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("MediaRecorder", class {
    static isTypeSupported = () => true;
    state = "inactive";
    start() {
      this.state = "recording";
      recordings++;
    }
    stop() {
      this.state = "inactive";
    }
  });
});

it("turns the mic off, and doesn't record, if released while the permission prompt is open", async () => {
  const recorder = new Recorder();
  void recorder.start();
  recorder.release();
  await answerPrompts();
  expect(mics.map((m) => m.readyState)).toEqual(["ended"]);
  expect(recordings).toBe(0);
});

it("opens one mic when asked twice at once, and can open it again later", async () => {
  const recorder = new Recorder();
  void recorder.prepare();
  void recorder.start();
  await answerPrompts();
  expect(mics).toHaveLength(1);
  expect(recordings).toBe(1);
  recorder.release();
  expect(mics[0]?.readyState).toBe("ended");
  void recorder.start();
  await answerPrompts();
  expect(mics[1]?.readyState).toBe("live");
});

it("asks again after the player blocks the mic", async () => {
  const recorder = new Recorder();
  vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValueOnce(new Error("blocked"));
  await expect(recorder.prepare()).rejects.toThrow("blocked");
  void recorder.start();
  await answerPrompts();
  expect(recordings).toBe(1);
});

describe("between turns", () => {
  const phone = (userAgent: string) => {
    vi.stubGlobal("navigator", { mediaDevices: navigator.mediaDevices, userAgent, maxTouchPoints: 5 });
  };

  it.each([
    ["iPhone", IPHONE],
    ["iPad", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"],
  ])("keeps the mic on but stops recording on %s, so the prompt doesn't come back", async (_, userAgent) => {
    phone(userAgent);
    const recorder = new Recorder();
    void recorder.start();
    await answerPrompts();
    recorder.rest();
    expect(mics[0]?.readyState).toBe("live");
    expect(await recorder.stop()).toBeNull(); // nothing is recording
    expect(await recorder.start()).toBe(true);
    expect(recordings).toBe(2);
    expect(mics).toHaveLength(1);
    recorder.release();
    expect(mics[0]?.readyState).toBe("ended");
  });

  it("turns the mic off on other devices", async () => {
    phone("Mozilla/5.0 (Linux; Android 16) Chrome/150.0.0.0 Mobile");
    const recorder = new Recorder();
    void recorder.start();
    await answerPrompts();
    recorder.rest();
    expect(mics[0]?.readyState).toBe("ended");
  });

  it("turns the mic off on iPhone if the permission prompt is answered after the turn", async () => {
    phone(IPHONE);
    const recorder = new Recorder();
    void recorder.start();
    recorder.rest();
    await answerPrompts();
    expect(mics.map((m) => m.readyState)).toEqual(["ended"]);
    expect(recordings).toBe(0);
  });
});
