import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { source, stubEventSource } from "../test/eventsource";
import { json, mockFetch } from "../test/fetch";
import { resetMeForTests } from "./me";
import { RoomsPage } from "./RoomsPage";

stubEventSource();

const rooms = [
  { id: "open12", name: "Friday karaoke", hostName: "José", phase: "lobby", players: ["José"], created: 1 },
  { id: "busy34", name: "Sunday", hostName: "Ana", phase: "playing", players: ["Ana", "Leo"], created: 2 },
];

beforeEach(() => {
  resetMeForTests();
  history.replaceState(null, "", "/rooms");
});

async function showRooms(join: () => Response) {
  const calls = mockFetch(({ url }) => (url === "/api/me" ? json({ login: "raissa@tail.net", name: "Raissa" }) : join()));
  render(<RoomsPage />);
  await screen.findByRole("heading", { name: "Open rooms" });
  act(() => {
    source().onopen?.();
    source().onmessage?.({ data: JSON.stringify(rooms) });
  });
  return calls;
}

it("reads each room as sentences, with buttons that name the host, and only watching for games in progress", async () => {
  await showRooms(() => json({}));
  expect(screen.getByText("Hosted by José. 1 player: José.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Join Friday karaoke, hosted by José" })).toBeDefined();
  expect(screen.getByRole("link", { name: "Watch Sunday, hosted by Ana" }).getAttribute("href")).toBe("/room/busy34");
  expect(screen.queryByRole("button", { name: /Join Sunday/ })).toBeNull();
});

it("joins in one tap, then opens the room", async () => {
  const calls = await showRooms(() => new Response(null, { status: 204 }));
  await userEvent.click(screen.getByRole("button", { name: /Join Friday karaoke/ }));
  expect(calls.find((c) => c.url === "/api/rooms/open12/join")?.init.method).toBe("POST");
  expect(location.pathname).toBe("/room/open12");
});

it("stays put and says why when joining fails", async () => {
  await showRooms(() => json({ error: "the room is full" }, 409));
  await userEvent.click(screen.getByRole("button", { name: /Join Friday karaoke/ }));
  expect((await screen.findByRole("alert")).textContent).toBe("the room is full");
  expect(location.pathname).toBe("/rooms");
});
