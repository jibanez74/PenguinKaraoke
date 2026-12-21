import { describe, expect, it } from "vitest";
import { json, mockFetch, offline } from "../test/fetch";
import { ApiError, createRoom, decide, me, roomEvents, sendRecording, setMyDecks } from "./api";

describe("me", () => {
  it("returns the signed-in user", async () => {
    mockFetch(() => json({ login: "jose@example.com", name: "José", picture: 42 }));
    expect(await me()).toEqual({ login: "jose@example.com", name: "José", picture: undefined });
  });

  it.each([
    ["null", () => json(null)],
    ["an error status", () => json({ error: "nope" }, 401)],
  ])("is null when the server answers %s", async (_, reply) => {
    mockFetch(reply);
    expect(await me()).toBeNull();
  });

  it("is unreachable when the server doesn't answer at all", async () => {
    offline();
    expect(await me()).toBe("unreachable");
  });
});

describe("room actions", () => {
  it("creates a room", async () => {
    const calls = mockFetch(() => json({ id: "abcd23" }, 201));
    expect(await createRoom("Friday karaoke")).toBe("abcd23");
    expect(calls[0]?.init).toMatchObject({ method: "POST", body: JSON.stringify({ name: "Friday karaoke" }) });
  });

  it("turns error answers into an ApiError with the server's message and status", async () => {
    mockFetch(() => json({ error: "the game has started" }, 409));
    const err: unknown = await decide("abcd23", 2, true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, message: "the game has started" });
  });

  it("sends JSON bodies, form uploads and encoded paths", async () => {
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    await setMyDecks("a/b", null);
    await sendRecording("abcd23", 3, new Blob(["x"], { type: "audio/ogg" }));
    expect(calls[0]).toMatchObject({ url: "/api/rooms/a%2Fb/my-decks", init: { method: "PUT", body: '{"langs":[]}' } });
    expect(calls[1]?.url).toBe("/api/rooms/abcd23/turns/3/recording");
    expect(((calls[1]?.init.body as FormData).get("audio") as File).name).toBe("turn.ogg");
    expect(roomEvents("abcd23")).toBe("/api/rooms/abcd23/events");
  });
});
