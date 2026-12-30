import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { announcements } from "../test/announcements";
import { refuse, source, stubEventSource } from "../test/eventsource";
import { json, mockFetch } from "../test/fetch";
import { onIphone, stubMic } from "../test/mic";
import { ana, jose, raissa, roomView, seenBy } from "../test/rooms";
import { resetMeForTests } from "./me";
import { RoomPage } from "./RoomPage";

stubEventSource();
beforeEach(resetMeForTests);

const send = (data: unknown) => {
  act(() => {
    source().onmessage?.({ data: JSON.stringify(data) });
  });
};

it.each([
  ["says a room is gone once the server no longer has it", 404, "This room is gone"],
  ["keeps the room on screen while the server is down", 502, "Connection lost. Reconnecting…"],
])("%s", async (_, status, text) => {
  mockFetch(({ url }) => (url === "/api/me" ? json(raissa) : json({}, status)));
  render(<RoomPage id="abcd23" />);
  await screen.findByText("Opening the room…");
  send(seenBy(raissa, roomView()));
  act(refuse);
  expect(await screen.findByText(text)).toBeDefined();
  expect(screen.queryByRole("heading", { name: "Friday" }) !== null).toBe(status === 502);
  expect(document.activeElement).toBe(status === 404 ? screen.getByRole("heading", { name: text }) : document.body);
});

it("announces the winner even if they've left since", async () => {
  const said = announcements();
  mockFetch(() => json(raissa));
  render(<RoomPage id="abcd23" />);
  await screen.findByText("Opening the room…");
  send(seenBy(raissa, roomView({ phase: "playing", turn: { n: 1, singer: jose.id, word: "love", lang: "en", points: 1, stage: "singing", skipped: false, pass: false, missed: false } })));
  const { results } = roomView({ phase: "finished" });
  send(seenBy(raissa, roomView({ phase: "finished", winner: jose.id, results }, [raissa, ana])));
  await vi.waitFor(() => { expect(said).toContain("José wins the game!"); });
});

it.each([
  ["you're no longer in the room", seenBy(raissa, roomView({}, [jose, ana]))],
  ["the room is gone", { gone: true }],
])("turns an iPhone's mic off when %s", async (_, after) => {
  onIphone();
  const mics = stubMic();
  mockFetch(() => json(raissa));
  render(<RoomPage id="abcd23" />);
  await screen.findByText("Opening the room…");
  send(seenBy(raissa, roomView()));
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  await screen.findByText("Microphone ready");
  send(seenBy(raissa, roomView({ phase: "playing", turn: { n: 1, singer: jose.id, word: "love", lang: "en", points: 1, stage: "singing", skipped: false, pass: false, missed: false } })));
  expect(mics.map((m) => m.readyState)).toEqual(["live"]);
  send(seenBy(raissa, roomView()));
  expect(mics[0]?.readyState).toBe("ended"); // the game is over
  await userEvent.click(screen.getByRole("button", { name: "Allow microphone" }));
  await screen.findByText("Microphone ready");
  expect(mics[1]?.readyState).toBe("live");
  send(after);
  expect(mics[1]?.readyState).toBe("ended");
});
