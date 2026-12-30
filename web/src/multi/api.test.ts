import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, offline } from "../test/fetch";
import { ApiError, createRoom, decide, me, roomEvents, roomGone, sendRecording, setMyDecks } from "./api";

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

  it.each([
    ["nothing answers", offline],
    ["Tailscale answers for a server that's down", () => mockFetch(() => new Response("bad gateway", { status: 502 }))],
  ])("is unreachable when %s", async (_, down) => {
    down();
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
    await sendRecording("abcd23", 3, new Blob(["x"], { type: "audio/ogg" }), () => true);
    expect(calls[0]).toMatchObject({ url: "/api/rooms/a%2Fb/my-decks", init: { method: "PUT", body: '{"langs":[]}' } });
    expect(calls[1]?.url).toBe("/api/rooms/abcd23/turns/3/recording");
    expect(((calls[1]?.init.body as FormData).get("audio") as File).name).toBe("turn.ogg");
    expect(roomEvents("abcd23")).toBe("/api/rooms/abcd23/events");
  });
});

it("roomGone gives up on a server that doesn't answer, so reconnecting can go on", async () => {
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  mockFetch(({ init }) => (init.signal?.aborted ? Promise.reject(new Error("timed out")) : json({}, 404)));
  expect(await roomGone("abcd23")).toBe(false);
});

describe("sendRecording", () => {
  const accepted = () => new Response(null, { status: 202 });
  const send = async (wanted = () => true) => {
    const sent = sendRecording("abcd23", 1, new Blob(["x"]), wanted).then(() => "sent", (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    return sent;
  };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the server is restarting", () => json({}, 502)],
  ])("tries again when %s", async (_, fail) => {
    let tries = 0;
    const calls = mockFetch(() => (++tries < 3 ? fail() : accepted()));
    expect(await send()).toBe("sent");
    expect(calls).toHaveLength(3);
  });

  it("takes a second try being turned down as the first one having arrived", async () => {
    let tries = 0;
    mockFetch(() => json({}, ++tries === 1 ? 502 : 409));
    expect(await send()).toBe("sent");
  });

  it.each([400, 409])("doesn't repeat a recording the server refused with %i", async (status) => {
    const calls = mockFetch(() => json({ error: "no" }, status));
    expect(await send()).toMatchObject({ status, message: "no" });
    expect(calls).toHaveLength(1);
  });

  it("gives up once it's no longer wanted", async () => {
    let wanted = true;
    const calls = mockFetch(() => {
      wanted = false;
      return json({}, 502);
    });
    await send(() => wanted);
    expect(calls).toHaveLength(1);
  });
});
