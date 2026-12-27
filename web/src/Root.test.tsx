import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { resetMeForTests } from "./multi/me";
import Root from "./Root";
import { json, mockFetch } from "./test/fetch";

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
