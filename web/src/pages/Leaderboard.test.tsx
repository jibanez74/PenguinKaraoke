import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { resetMeForTests } from "../multi/me";
import { json, mockFetch, offline } from "../test/fetch";
import { Leaderboard } from "./Leaderboard";

const ana = { id: 3, name: "Ana", games: 2, wins: 1, points: 9, sung: 8, passed: 6, bestStreak: 3 };
const empty = { standings: [], highlights: {} };
const game = { id: 1, room: "Friday", ended: Date.UTC(2026, 10, 20, 12), winner: "Ana", scores: [{ name: "Ana", points: 9 }] };

beforeEach(resetMeForTests);

function show(user: object | null, reply: () => Response) {
  const calls = mockFetch(({ url }) => (url === "/api/me" ? json(user) : reply()));
  render(<Leaderboard />);
  return calls;
}
const jose = { login: "jose@tail.net", name: "José" };

it("asks visitors to sign in, without asking for the numbers", async () => {
  const calls = show(null, () => json({}));
  expect(await screen.findByRole("heading", { name: "Sign in with Tailscale" })).toBeDefined();
  expect(calls.map((c) => c.url)).toEqual(["/api/me"]);
});

it("offers another try when the server can't be reached", async () => {
  offline();
  render(<Leaderboard />);
  expect(await screen.findByText(/The game server didn't answer/)).toBeDefined();
  mockFetch(({ url }) => json(url === "/api/me" ? jose : { month: empty, all: empty, recent: [] }));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { name: "No finished games yet" })).toBeDefined();
});

it("says what went wrong, and loads when tried again", async () => {
  let broken = true;
  show(jose, () => (broken ? json({ error: "the leaderboard can't be read right now" }, 500) : json({ month: empty, all: empty, recent: [] })));
  expect(await screen.findByText("the leaderboard can't be read right now")).toBeDefined();
  broken = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { name: "No finished games yet" })).toBeDefined();
});

it("shows a month without games, and the earlier ones under All time", async () => {
  show(jose, () => json({ month: empty, all: { standings: [ana], highlights: {} }, recent: [game] }));
  expect(await screen.findByText(/No finished games this month yet/)).toBeDefined();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText("Ana won. Ana 9")).toBeDefined();
  await userEvent.click(screen.getByRole("radio", { name: "All time" }));
  expect(screen.getByRole("row", { name: /Ana/ }).textContent).toContain("75%");
});
