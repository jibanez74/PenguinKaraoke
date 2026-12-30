import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, EMPTY_GAME, gameStore, type Saved } from "./game";
import { resetMeForTests } from "./multi/me";
import Root from "./Root";
import { json, mockFetch } from "./test/fetch";
import { GAME_KEY, savedElsewhere } from "./test/otherTab";

beforeEach(() => {
  resetMeForTests();
  mockFetch(() => json(null));
});

const open = (path: string) => {
  history.replaceState(null, "", path);
  render(<Root />);
};

describe("pages", () => {
  it.each([
    ["/", "Sing the word", "Home"],
    ["/rooms", "Rooms", "Rooms"],
    ["/rooms/", "Rooms", "Rooms"],
    ["/about", "About the game", "About"],
    ["/leaderboard", "Leaderboard", "Leaderboard"],
  ])("%s shows its page and marks it in the menu", async (path, heading, current) => {
    open(path);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeDefined();
    const menu = screen.getByRole("navigation", { name: "Main" });
    expect(within(menu).getByRole("link", { current: "page" }).textContent).toBe(current);
  });

  it("shows not found for unknown addresses", () => {
    open("/nope");
    expect(screen.getByRole("heading", { level: 1, name: "We couldn't find that page" })).toBeDefined();
  });

  it("moves between pages from the menu without reloading", async () => {
    open("/");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "About" }));
    expect(location.pathname).toBe("/about");
    expect(screen.getByRole("heading", { level: 1, name: "About the game" })).toBeDefined();
  });

  it("sends signed-out players from Rooms to Tailscale sign-in, with the one-phone game as a way out", async () => {
    open("/rooms");
    expect(await screen.findByRole("heading", { name: "Sign in with Tailscale" })).toBeDefined();
    expect(screen.getByRole("link", { name: /Play on one phone/ }).getAttribute("href")).toBe("/local");
  });
});

describe("coming back to the one-phone game after playing on in another tab", () => {
  const older: Saved = { ...EMPTY_GAME, scores: [1, 0], turn: 1 };
  const newer: Saved = { ...EMPTY_GAME, scores: [4, 3] };
  const won: Saved = { ...EMPTY_GAME, scores: [DEFAULT_SETTINGS.target, 3], open: true };
  const drawCard = () => screen.findByRole("button", { name: "Draw a card" });
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn() }));
  });
  afterEach(() => {
    gameStore.set(EMPTY_GAME);
  });

  const follow = async (name: RegExp, path: string) => {
    const [link] = await screen.findAllByRole("link", { name });
    if (link) await userEvent.click(link);
    expect(location.pathname).toBe(path);
  };

  /** Leaves `here` for the home page, and comes back once another tab has saved `there`. */
  const comeBack = async (here: Saved, there: Saved) => {
    gameStore.set(here);
    open("/local");
    await follow(/Home/, "/");
    savedElsewhere(GAME_KEY, there);
    await follow(/one phone|one device/i, "/local");
  };

  it("goes on with the newer game", async () => {
    await comeBack(older, newer);
    await userEvent.click(await drawCard());
    expect(JSON.parse(localStorage.getItem(GAME_KEY) ?? "")).toMatchObject({ scores: [4, 3] });
  });

  it("shows a win from that tab", async () => {
    await comeBack(older, won);
    expect(await screen.findByRole("heading", { name: "Player 1 wins!" })).toBeDefined();
  });

  it("doesn't show a win that tab has moved on from", async () => {
    await comeBack(won, newer);
    expect(await drawCard()).toBeDefined();
    expect(screen.queryByRole("heading", { name: /wins!/ })).toBeNull();
  });
});
