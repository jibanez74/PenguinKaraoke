// Records the singer's turn with MediaRecorder. The mic stream stays open
// between rounds so the browser only asks for permission once.

const TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

export class Recorder {
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];

  static supported(): boolean {
    // mediaDevices is missing outside secure contexts, whatever the DOM types say.
    return typeof window !== "undefined" && "MediaRecorder" in window && "mediaDevices" in navigator;
  }

  /** Opens the mic (asking for permission if needed) without recording yet. */
  async prepare(): Promise<MediaStream> {
    if (!this.stream || this.stream.getAudioTracks().every((t) => t.readyState === "ended")) {
      // Singing sounds better to the judge without voice-call processing.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
    }
    return this.stream;
  }

  async start(): Promise<void> {
    await this.prepare();
    if (!this.stream) return;
    this.discard();
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : undefined);
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.rec.start(1000);
  }

  pause() {
    if (this.rec?.state === "recording") this.rec.pause();
  }

  resume() {
    if (this.rec?.state === "paused") this.rec.resume();
  }

  /** Stops recording and returns the clip, or null if nothing was recording. */
  stop(): Promise<Blob | null> {
    const rec = this.rec;
    this.rec = null;
    if (!rec || rec.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: rec.mimeType || "audio/webm" });
        this.chunks = [];
        resolve(blob.size ? blob : null);
      };
      rec.stop();
    });
  }

  /** Throws away any recording in progress. */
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

  release() {
    this.discard();
    this.stream?.getTracks().forEach((t) => { t.stop(); });
    this.stream = null;
  }
}
