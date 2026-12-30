import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useAnnouncement } from "../announcer";
import { Recorder } from "../recorder";
import { announcements } from "../test/announcements";
import { json, mockFetch, type Call } from "../test/fetch";
import { onIphone, promptingMic, stubMic } from "../test/mic";
import { ana, jose, raissa, roomView, seenBy } from "../test/rooms";
import type { RoomSettings, RoomView } from "./api";
import { Lobby } from "./Lobby";

const lobby = (room: RoomView, user: { id: number }) => render(<Lobby room={seenBy(user, room)} recorder={new Recorder()} onError={vi.fn()} onLeft={vi.fn()} />);
const status = () => screen.getByRole("status");

describe("the next step", () => {
  it.each([
    ["a visitor", roomView(), ana, "Join to play", "José starts the game when everyone's in."],
    ["a guest", roomView(), raissa, "You're in", "Waiting for José to start the game."],
    ["a guest after a game", roomView({ phase: "finished" }), raissa, "You're in", "Waiting for José to start a new game."],
    ["a player once the host is gone", roomView({ hostGone: true }), raissa, "The host is offline", "Any player can start the game or change the rules. Whoever does becomes the host."],
    ["a visitor once the host is gone", roomView({ hostGone: true }), ana, "Join to play", "José starts the game when everyone's in."],
    ["the host with enough players", roomView(), jose, "Ready when you are", "2 players are in. Once the game starts, nobody else can join until it's over."],
  ])("tells %s what happens next", (_, room, user, title, text) => {
    lobby(room, user);
    expect(status().textContent).toBe(title + text);
  });

  it("gives each person only their own action", () => {
    lobby(roomView(), ana);
    expect(screen.getByRole("button", { name: "Join this room" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start the game" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Your settings" })).toBeNull();
  });

  it("keeps Start reachable but unavailable until a second player joins, and says why", async () => {
    const calls = mockFetch(() => json({}));
    lobby(roomView({}, [jose]), jose);
    const start = screen.getByRole("button", { name: "Start the game" });
    expect(start.getAttribute("aria-disabled")).toBe("true");
    expect(start.hasAttribute("disabled")).toBe(false);
    expect(start.getAttribute("aria-describedby")).toBe("next-detail");
    expect(status().textContent).toContain("You need at least one more player");
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    const { result } = renderHook(() => useAnnouncement());
    await userEvent.click(start);
    act(() => {
      frames.forEach((cb) => {
        cb(0);
      });
    });
    expect(result.current).toBe("You need at least one more player to start.");
    expect(calls).toHaveLength(0);
  });

  it("starts the game when the host can", async () => {
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    lobby(roomView({ phase: "finished" }), jose);
    await userEvent.click(screen.getByRole("button", { name: "Play again" }));
    expect(calls[0]?.url).toBe("/api/rooms/abcd23/start");
  });
});

it.each([
  ["the host", roomView(), jose, true],
  ["a guest", roomView(), raissa, false],
  ["a guest once the host is gone", roomView({ hostGone: true }), raissa, true],
])("lets %s run the room, or not", (_, room, user, runs) => {
  lobby(room, user);
  expect(screen.queryByRole("button", { name: "Start the game" }) !== null).toBe(runs);
  expect(screen.queryByLabelText("Time per card") !== null).toBe(runs);
});

describe("changing the rules", () => {
  const change = (label: string, value: string) => userEvent.selectOptions(screen.getByLabelText(label), value);
  const sent = (calls: Call[]) => calls.map((c) => JSON.parse(c.init.body as string) as RoomSettings);
  const props = { recorder: new Recorder(), onError: vi.fn(), onLeft: vi.fn() };
  /** Each request waits until the test answers it. */
  const slowServer = () => {
    const answers: ((res: Response) => void)[] = [];
    const calls = mockFetch(() => new Promise((ok) => answers.push(ok)));
    const answer = (i: number, res = new Response(null, { status: 204 })) => act(async () => { answers[i]?.(res); await new Promise((r) => setTimeout(r)); });
    return { calls, answer };
  };

  it("keeps the first of two quick changes, and sends them in order", async () => {
    const { calls, answer } = slowServer();
    lobby(roomView(), jose);
    await change("Time per card", "30");
    await userEvent.click(screen.getByRole("checkbox", { name: "Español" }));
    await change("Play to", "10");
    expect(calls).toHaveLength(1); // the others wait for its answer
    for (let i = 0; i < 3; i++) await answer(i);
    expect(sent(calls)).toMatchObject([
      { secs: 30, langs: ["en"] },
      { secs: 30, langs: ["en", "es"] },
      { secs: 30, langs: ["en", "es"], target: 10 },
    ]);
  });

  it("goes by the last change, not by older news that arrives while it's sent", async () => {
    const { calls, answer } = slowServer();
    const { rerender } = render(<Lobby room={roomView()} {...props} />);
    await change("Time per card", "30");
    await change("Play to", "10");
    await answer(0);
    rerender(<Lobby room={roomView()} {...props} />); // a player's phone woke up, before the change got here
    await answer(1);
    await change("Judge speaks in", "es");
    expect(sent(calls)[2]).toMatchObject({ secs: 30, target: 10, judgeLang: "es" });
  });

  it("doesn't repeat a change the server refused", async () => {
    let answer = () => json({ error: "no" }, 400);
    const calls = mockFetch(() => answer());
    lobby(roomView(), jose);
    await change("Time per card", "30");
    answer = () => new Response(null, { status: 204 });
    await change("Play to", "10");
    expect(sent(calls)[1]).toEqual({ ...roomView().settings, target: 10 });
  });

  it.each([
    ["saved", new Response(null, { status: 204 }), 30],
    ["refused", json({ error: "no" }, 400), 60],
  ])("keeps a change from another tab that arrives before this one's is %s", async (_, res, secs) => {
    const { calls, answer } = slowServer();
    const { rerender } = render(<Lobby room={roomView()} {...props} />);
    await change("Time per card", "30");
    rerender(<Lobby room={roomView({ settings: { ...roomView().settings, target: 10 } })} {...props} />);
    await answer(0, res);
    await change("Judge speaks in", "es");
    expect(sent(calls)[1]).toMatchObject({ secs, target: 10, judgeLang: "es" });
  });

  it("starts from the room's newest rules, whoever set them", async () => {
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    const { rerender } = render(<Lobby room={roomView()} {...props} />);
    await change("Time per card", "30");
    rerender(<Lobby room={roomView({ settings: { ...roomView().settings, secs: 90 } })} {...props} />);
    await change("Play to", "10");
    expect(sent(calls)[1]).toMatchObject({ secs: 90, target: 10 });
  });
});

describe("removing players", () => {
  const room = roomView({}, [jose, raissa, ana]);
  room.players = room.players.map((p) => ({ ...p, online: p.id !== ana.id }));
  const removes = () => screen.queryAllByRole("button", { name: /^Remove/ });

  it("is for the host, and only players who are offline", async () => {
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    lobby(room, jose);
    expect(removes().map((b) => b.getAttribute("aria-label"))).toEqual(["Remove Ana"]);
    await userEvent.click(screen.getByRole("button", { name: "Remove Ana" }));
    expect(calls[0]).toMatchObject({ url: "/api/rooms/abcd23/remove", init: { body: JSON.stringify({ player: ana.id }) } });
  });

  it("says who went, and leaves the keyboard at the player list", async () => {
    const said = announcements();
    mockFetch(() => new Response(null, { status: 204 }));
    lobby(room, jose);
    await userEvent.click(screen.getByRole("button", { name: "Remove Ana" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Players (3)" }));
    await vi.waitFor(() => { expect(said).toEqual(["Ana removed."]); });
  });

  it("isn't for guests", () => {
    lobby(room, raissa);
    expect(removes()).toEqual([]);
  });
});

it("names the player list once and reads each player's tags as a phrase", () => {
  lobby(roomView(), jose);
  const list = screen.getByRole("list");
  expect(list.hasAttribute("aria-label")).toBe(false);
  expect(list.children[0]?.textContent).toBe("JJosé, you, host. Here");
});

it("a mic prompt left open when the game starts doesn't stop the turn's recording", async () => {
  const { mics, answerPrompts } = promptingMic();
  const recorder = new Recorder();
  const { unmount } = render(<Lobby room={roomView()} recorder={recorder} onError={vi.fn()} onLeft={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  unmount(); // the game starts, and it's José's turn
  const started = recorder.start();
  await act(answerPrompts);
  expect(await started).toBe(true);
  expect(mics.map((m) => m.readyState)).toEqual(["ended", "live"]);
});

it.each([
  ["stays on for the game on iPhone, and says so", true],
  ["goes off until your turn elsewhere", false],
])("a mic allowed in the lobby %s", async (_, iphone) => {
  if (iphone) onIphone();
  const mics = stubMic();
  const recorder = new Recorder();
  const { unmount } = render(<Lobby room={roomView()} recorder={recorder} onError={vi.fn()} onLeft={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  expect(await screen.findByText("Microphone ready")).toBeDefined();
  expect(screen.queryByText(/^It stays on until the game ends/) !== null).toBe(iphone);
  unmount(); // the game starts
  expect(mics[0]?.readyState).toBe(iphone ? "live" : "ended");
  expect(await recorder.start()).toBe(true);
  expect(mics).toHaveLength(iphone ? 1 : 2);
});
