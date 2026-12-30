import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useAnnouncement } from "../announcer";
import { Recorder } from "../recorder";
import { json, mockFetch } from "../test/fetch";
import { onIphone, stubMic } from "../test/mic";
import { ana, jose, raissa, roomView } from "../test/rooms";
import type { RoomView, User } from "./api";
import { Lobby } from "./Lobby";

const lobby = (room: RoomView, user: User) => render(<Lobby room={room} user={user} recorder={new Recorder()} onError={vi.fn()} onLeft={vi.fn()} />);
const status = () => screen.getByRole("status");

describe("the next step", () => {
  it.each([
    ["a visitor", roomView(), ana, "Join to play", "José starts the game when everyone's in."],
    ["a guest", roomView(), raissa, "You're in", "Waiting for José to start the game."],
    ["a guest after a game", roomView({ phase: "finished" }), raissa, "You're in", "Waiting for José to start a new game."],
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

it("names the player list once and reads each player's tags as a phrase", () => {
  lobby(roomView(), jose);
  const list = screen.getByRole("list");
  expect(list.hasAttribute("aria-label")).toBe(false);
  expect(list.children[0]?.textContent).toBe("JJosé, you, host. Here");
});

it("a mic prompt left open when the game starts doesn't stop the turn's recording", async () => {
  const allow: (() => void)[] = [];
  const mics: { readyState: string }[] = [];
  const getUserMedia = () =>
    new Promise((resolve) => {
      allow.push(() => {
        const mic = { readyState: "live", stop() { this.readyState = "ended"; } };
        mics.push(mic);
        resolve({ getAudioTracks: () => [mic], getTracks: () => [mic] });
      });
    });
  vi.spyOn(Recorder, "supported").mockReturnValue(true);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.stubGlobal("MediaRecorder", class {
    static isTypeSupported = () => true;
    state = "inactive";
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; }
  });

  const recorder = new Recorder();
  const { unmount } = render(<Lobby room={roomView()} user={jose} recorder={recorder} onError={vi.fn()} onLeft={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  unmount(); // the game starts, and it's José's turn
  const started = recorder.start();
  await act(async () => {
    allow.forEach((yes) => { yes(); });
    await new Promise((r) => setTimeout(r));
  });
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
  const { unmount } = render(<Lobby room={roomView()} user={jose} recorder={recorder} onError={vi.fn()} onLeft={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  expect(await screen.findByText("Microphone ready")).toBeDefined();
  expect(screen.queryByText(/^It stays on until the game ends/) !== null).toBe(iphone);
  unmount(); // the game starts
  expect(mics[0]?.readyState).toBe(iphone ? "live" : "ended");
  expect(await recorder.start()).toBe(true);
  expect(mics).toHaveLength(iphone ? 1 : 2);
});
