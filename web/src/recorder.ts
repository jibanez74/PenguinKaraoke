// The one-phone game keeps the mic stream open between rounds, so the browser asks for permission only once.
// Rooms turn it off between turns, except on iPhone and iPad: a home screen app there asks again about a
// minute after the mic goes off, but not while it's on (https://bugs.webkit.org/show_bug.cgi?id=215884).

import { isAppleMobile } from "./pwa";

const TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

export class Recorder {
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private opening: Promise<MediaStream | null> | null = null;
  private releases = 0;

  static supported(): boolean {
    // mediaDevices is missing outside secure contexts, whatever the DOM types say.
    return typeof window !== "undefined" && "MediaRecorder" in window && "mediaDevices" in navigator;
  }

  private live(): boolean {
    return this.stream?.getAudioTracks().some((t) => t.readyState !== "ended") ?? false;
  }

  /** Opens the mic. Null if release() was called before the player answered the permission prompt. */
  prepare(): Promise<MediaStream | null> {
    if (this.live()) return Promise.resolve(this.stream);
    // Callers share one request: a second stream would never be stopped.
    this.opening ??= this.open();
    return this.opening;
  }

  private async open(): Promise<MediaStream | null> {
    const releases = this.releases;
    try {
      // Singing sounds better to the judge without voice-call processing.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
      if (releases !== this.releases) {
        stream.getTracks().forEach((t) => { t.stop(); });
        return null;
      }
      this.stream = stream;
      return stream;
    } finally {
      if (releases === this.releases) this.opening = null;
    }
  }

  /** False if release() was called before the recording could start. */
  async start(): Promise<boolean> {
    if (!(await this.prepare()) || !this.stream) return false;
    this.discard();
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : undefined);
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.rec.start(1000);
    return true;
  }

  pause() {
    if (this.rec?.state === "recording") this.rec.pause();
  }

  resume() {
    if (this.rec?.state === "paused") this.rec.resume();
  }

  /** Stops recording and returns the clip, or null if nothing was recorded. */
  stop(): Promise<Blob | null> {
    const rec = this.rec;
    this.rec = null;
    if (!rec) return Promise.resolve(null);
    const clip = () => {
      const blob = new Blob(this.chunks, { type: rec.mimeType || "audio/webm" });
      this.chunks = [];
      return blob.size ? blob : null;
    };
    // The browser stops it by itself when the mic is cut off, by a phone call for example.
    if (rec.state === "inactive") return Promise.resolve(clip());
    return new Promise((resolve) => {
      rec.onstop = () => {
        resolve(clip());
      };
      rec.stop();
    });
  }

  discard() {
    const rec = this.rec;
    this.rec = null;
    if (rec && rec.state !== "inactive") {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.stop();
    }
    this.chunks = [];
  }

  /** Between turns: stops recording, and turns the mic off where that won't bring the permission prompt back. */
  rest() {
    if (this.live() && isAppleMobile()) this.discard();
    else this.release();
  }

  /** Turns the mic off. */
  release() {
    this.releases++;
    this.opening = null;
    this.discard();
    this.stream?.getTracks().forEach((t) => { t.stop(); });
    this.stream = null;
  }
}
