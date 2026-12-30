// Client for internal/rooms/http.go.
import { errorMessage, recordingForm, type Verdict } from "../api";

export interface User {
  name: string;
  picture?: string;
}

export interface RoomSettings {
  langs: ("en" | "es" | "pt")[];
  secs: number;
  target: number;
  judgeLang: "en" | "es" | "pt";
}

export interface PlayerView extends User {
  /** Their number in this room. The host, the winner and singers are given by it too. */
  id: number;
  score: number;
  /** Decks for this player's own turns; missing means the room's. */
  langs?: RoomSettings["langs"];
  online: boolean;
}

export type Stage = "ready" | "singing" | "sending" | "judging" | "deciding" | "verdict";

export interface TurnView {
  n: number;
  singer: number;
  word: string;
  lang: "en" | "es" | "pt" | "";
  points: 1 | 2 | 3;
  stage: Stage;
  endsAt?: number;
  skipped: boolean;
  verdict?: Verdict;
  pass: boolean;
  missed: boolean;
  note?: string;
}

export interface RoundView {
  n: number;
  singer: number;
  word: string;
  lang: "en" | "es" | "pt";
  points: 1 | 2 | 3;
  pass: boolean;
  missed: boolean;
  song?: string;
  artist?: string;
}

export interface RoomView {
  id: string;
  name: string;
  host: number;
  /** This player's own ID; missing for someone who's only watching. */
  you?: number;
  /** Offline for long enough that any player may do the host's part. */
  hostGone: boolean;
  phase: "lobby" | "playing" | "finished";
  settings: RoomSettings;
  players: PlayerView[];
  turn?: TurnView;
  rounds: RoundView[];
  winner?: number;
  /** The finished game's players and scores, whoever has left or joined since. */
  results?: PlayerView[];
  judge: boolean;
  serverNow: number;
}

export interface RoomSummary {
  id: string;
  name: string;
  hostName: string;
  phase: RoomView["phase"];
  players: string[];
  created: number;
}

/** Whether you may do the host's part. Once the host is gone any player may, and becomes the host by doing it. */
export const mayHost = (room: RoomView) => room.host === room.you || (room.hostGone && room.you !== undefined);

/** Who won the finished game, even if they've left since. */
export const winnerOf = (room: RoomView) => room.results?.find((p) => p.id === room.winner);

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** No answer at all, or an error from the server or from Tailscale, which answers for it while it restarts: worth another try. */
const isServerDown = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

async function call(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const init: RequestInit = { method, signal };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await fetch(path, init);
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  return res;
}

/** Who's signed in: null when not signed in, "unreachable" when the server is down. */
export async function me(): Promise<User | null | "unreachable"> {
  try {
    const res = await call("GET", "/api/me");
    const u = (await res.json()) as unknown;
    if (typeof u === "object" && u !== null && "name" in u && typeof u.name === "string") {
      return { name: u.name, picture: "picture" in u && typeof u.picture === "string" ? u.picture : undefined };
    }
    return null;
  } catch (e) {
    return isServerDown(e) ? "unreachable" : null;
  }
}

export async function createRoom(name: string): Promise<string> {
  const res = await call("POST", "/api/rooms", { name });
  const j = (await res.json()) as { id?: unknown };
  if (typeof j.id !== "string") throw new Error("The server didn't return a room");
  return j.id;
}

const room = (id: string) => `/api/rooms/${encodeURIComponent(id)}`;
const turn = (id: string, n: number) => `${room(id)}/turns/${String(n)}`;

/** Whether the server no longer has the room. False if it can't be asked right now. */
export const roomGone = (id: string) =>
  call("GET", room(id), undefined, AbortSignal.timeout(5000)).then(
    () => false,
    (e: unknown) => e instanceof ApiError && e.status === 404,
  );
export const join = (id: string) => call("POST", `${room(id)}/join`);
export const leave = (id: string) => call("POST", `${room(id)}/leave`);
export const removePlayer = (id: string, player: number) => call("POST", `${room(id)}/remove`, { player });
export const start = (id: string) => call("POST", `${room(id)}/start`);
export const endGame = (id: string) => call("POST", `${room(id)}/end`);
export const setMyDecks = (id: string, langs: RoomSettings["langs"] | null) => call("PUT", `${room(id)}/my-decks`, { langs: langs ?? [] });
export const saveSettings = (id: string, s: RoomSettings) => call("PUT", `${room(id)}/settings`, s);
export const newWord = (id: string, n: number) => call("POST", `${turn(id, n)}/new-word`);
export const done = (id: string, n: number) => call("POST", `${turn(id, n)}/done`);
export const decide = (id: string, n: number, pass: boolean) => call("POST", `${turn(id, n)}/decide`, { pass });
export const speechUrl = (id: string, n: number) => `${turn(id, n)}/speech`;
export const roomEvents = (id: string) => `${room(id)}/events`;
export const roomsEvents = "/api/rooms/events";

/** Keeps trying while the server is down and the recording is still wanted, because a lost one costs the singer their turn. */
export async function sendRecording(id: string, n: number, audio: Blob, wanted: () => boolean): Promise<void> {
  for (let pause = 1000; wanted(); pause = Math.min(2 * pause, 4000)) {
    try {
      await call("POST", `${turn(id, n)}/recording`, recordingForm(audio));
      return;
    } catch (e) {
      // Turned down on a second try: the first one arrived, and only its answer was lost.
      if (pause > 1000 && e instanceof ApiError && e.status === 409) return;
      if (!isServerDown(e)) throw e;
    }
    await new Promise((r) => setTimeout(r, pause));
  }
}
