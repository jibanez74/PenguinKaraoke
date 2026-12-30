import { beforeEach, describe, expect, it, vi } from "vitest";
import { Recorder } from "./recorder";
import { IPHONE, promptingMic } from "./test/mic";

let mic: ReturnType<typeof promptingMic>;
beforeEach(() => {
  mic = promptingMic();
});

it("turns the mic off, and doesn't record, if released while the permission prompt is open", async () => {
  const recorder = new Recorder();
  void recorder.start();
  recorder.release();
  await mic.answerPrompts();
  expect(mic.mics.map((m) => m.readyState)).toEqual(["ended"]);
  expect(mic.recordings).toHaveBeenCalledTimes(0);
});

it("opens one mic when asked twice at once, and can open it again later", async () => {
  const recorder = new Recorder();
  void recorder.prepare();
  void recorder.start();
  await mic.answerPrompts();
  expect(mic.mics).toHaveLength(1);
  expect(mic.recordings).toHaveBeenCalledTimes(1);
  recorder.release();
  expect(mic.mics[0]?.readyState).toBe("ended");
  void recorder.start();
  await mic.answerPrompts();
  expect(mic.mics[1]?.readyState).toBe("live");
});

it("asks again after the player blocks the mic", async () => {
  const recorder = new Recorder();
  vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValueOnce(new Error("blocked"));
  await expect(recorder.prepare()).rejects.toThrow("blocked");
  void recorder.start();
  await mic.answerPrompts();
  expect(mic.recordings).toHaveBeenCalledTimes(1);
});

it("keeps what was sung before the mic was cut off, by a phone call for example", async () => {
  const recorder = new Recorder();
  void recorder.start();
  await mic.answerPrompts();
  (mic.recordings.mock.contexts[0] as MediaRecorder).stop(); // the browser does this when the mic goes away
  expect((await recorder.stop())?.size).toBeGreaterThan(0);
  expect(await recorder.stop()).toBeNull();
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
    await mic.answerPrompts();
    recorder.rest();
    expect(mic.mics[0]?.readyState).toBe("live");
    expect(await recorder.stop()).toBeNull(); // nothing is recording
    expect(await recorder.start()).toBe(true);
    expect(mic.recordings).toHaveBeenCalledTimes(2);
    expect(mic.mics).toHaveLength(1);
    recorder.release();
    expect(mic.mics[0]?.readyState).toBe("ended");
  });

  it("turns the mic off on other devices", async () => {
    phone("Mozilla/5.0 (Linux; Android 16) Chrome/150.0.0.0 Mobile");
    const recorder = new Recorder();
    void recorder.start();
    await mic.answerPrompts();
    recorder.rest();
    expect(mic.mics[0]?.readyState).toBe("ended");
  });

  it("turns the mic off on iPhone if the permission prompt is answered after the turn", async () => {
    phone(IPHONE);
    const recorder = new Recorder();
    void recorder.start();
    recorder.rest();
    await mic.answerPrompts();
    expect(mic.mics.map((m) => m.readyState)).toEqual(["ended"]);
    expect(mic.recordings).toHaveBeenCalledTimes(0);
  });
});
