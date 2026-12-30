import type { RoomView } from "../multi/api";

export const jose = { id: 1, name: "José" };
export const raissa = { id: 2, name: "Raissa" };
export const ana = { id: 3, name: "Ana" };

/** A room hosted by José, in the lobby with José and Raissa, as José sees it, unless `over` says otherwise. */
export function roomView(over: Partial<RoomView> = {}, players = [jose, raissa]): RoomView {
  const views = players.map((u) => ({ ...u, score: 0, online: true }));
  return {
    id: "abcd23",
    name: "Friday",
    host: jose.id,
    you: jose.id,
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

/** The room as sent to `user`, who may be only watching. */
export const seenBy = (user: { id: number }, room: RoomView): RoomView => ({ ...room, you: room.players.find((p) => p.id === user.id)?.id });
