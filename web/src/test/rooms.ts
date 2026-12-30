import type { RoomView } from "../multi/api";

export const jose = { login: "jose@example.com", name: "José" };
export const raissa = { login: "raissa@example.com", name: "Raissa" };
export const ana = { login: "ana@example.com", name: "Ana" };

/** A room hosted by José, in the lobby with José and Raissa, unless `over` says otherwise. */
export function roomView(over: Partial<RoomView> = {}, players = [jose, raissa]): RoomView {
  const views = players.map((u) => ({ ...u, score: 0, online: true }));
  return {
    id: "abcd23",
    name: "Friday",
    host: jose.login,
    hostGone: false,
    phase: "lobby",
    settings: { langs: ["en"], secs: 60, target: 0, judgeLang: "en" },
    players: views,
    results: over.phase === "finished" ? views : undefined,
    rounds: [],
    judge: true,
    serverNow: Date.now(),
    ...over,
  };
}
