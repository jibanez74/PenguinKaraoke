// Client for the multiplayer API (internal/rooms/http.go).

export interface User {
  login: string;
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
  score: number;
  /** Decks for this player's own turns; missing means the room's. */
  langs?: RoomSettings["langs"];
  online: boolean;
}

export interface RoomVerdict {
  heard: string;
  sang: boolean;
  word_found: boolean;
  real_song: boolean;
  song: string;
  artist: string;
  pass: boolean;
  say: string;
}

export type Stage = "ready" | "singing" | "sending" | "judging" | "deciding" | "verdict";

export interface TurnView {
  n: number;
  singer: string;
  word: string;
  lang: "en" | "es" | "pt" | "";
  points: 1 | 2 | 3;
  stage: Stage;
  endsAt?: number;
  skipped: boolean;
  verdict?: RoomVerdict;
  pass: boolean;
  missed: boolean;
  note?: string;
}

export interface RoundView {
  n: number;
  singer: string;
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
  host: string;
  phase: "lobby" | "playing" | "finished";
  settings: RoomSettings;
  players: PlayerView[];
  turn?: TurnView;
  rounds: RoundView[];
  winner?: string;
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

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = { method };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await fetch(path, init);
  if (!res.ok) {
    let msg = `Something went wrong (${String(res.status)})`;
    try {
      const j = (await res.json()) as unknown;
      if (typeof j === "object" && j !== null && "error" in j && typeof j.error === "string") msg = j.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, msg);
  }
  return res;
}

/** Who's signed in: null when not signed in, "unreachable" when the server didn't answer at all. */
export async function me(): Promise<User | null | "unreachable"> {
  try {
    const res = await call("GET", "/api/me");
    const u = (await res.json()) as unknown;
    if (typeof u === "object" && u !== null && "login" in u && typeof u.login === "string" && "name" in u && typeof u.name === "string") {
      return { login: u.login, name: u.name, picture: "picture" in u && typeof u.picture === "string" ? u.picture : undefined };
    }
    return null;
  } catch (e) {
    return e instanceof ApiError ? null : "unreachable";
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

export const join = (id: string) => call("POST", `${room(id)}/join`);
export const leave = (id: string) => call("POST", `${room(id)}/leave`);
export const start = (id: string) => call("POST", `${room(id)}/start`);
export const setMyDecks = (id: string, langs: RoomSettings["langs"] | null) => call("PUT", `${room(id)}/my-decks`, { langs: langs ?? [] });
export const saveSettings = (id: string, s: RoomSettings) => call("PUT", `${room(id)}/settings`, s);
export const newWord = (id: string, n: number) => call("POST", `${turn(id, n)}/new-word`);
export const done = (id: string, n: number) => call("POST", `${turn(id, n)}/done`);
export const decide = (id: string, n: number, pass: boolean) => call("POST", `${turn(id, n)}/decide`, { pass });
export const speechUrl = (id: string, n: number) => `${turn(id, n)}/speech`;
export const roomEvents = (id: string) => `${room(id)}/events`;
export const roomsEvents = "/api/rooms/events";

export function sendRecording(id: string, n: number, audio: Blob) {
  const ext = audio.type.includes("mp4") ? "m4a" : audio.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("audio", audio, `turn.${ext}`);
  return call("POST", `${turn(id, n)}/recording`, form);
}
