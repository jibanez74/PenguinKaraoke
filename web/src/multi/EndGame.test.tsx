import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { json, mockFetch } from "../test/fetch";
import { EndGame } from "./EndGame";

it("asks first, and a double tap doesn't end the game", async () => {
  const calls = mockFetch(() => new Response(null, { status: 204 }));
  render(<EndGame roomId="abcd23" hostGone={false} onError={vi.fn()} />);
  await userEvent.dblClick(screen.getByRole("button", { name: "End game" }));
  expect(calls).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "End game" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep playing" }));
  await userEvent.dblClick(screen.getByRole("button", { name: "End it for everyone" }));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ url: "/api/rooms/abcd23/end", init: { method: "POST" } });
});

it("says why any player can end it, and reports the server's error", async () => {
  mockFetch(() => json({ error: "only the host can do that" }, 403));
  const onError = vi.fn();
  render(<EndGame roomId="abcd23" hostGone onError={onError} />);
  expect(screen.getByText(/The host is offline/)).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "End game" }));
  await userEvent.click(screen.getByRole("button", { name: "End it for everyone" }));
  await vi.waitFor(() => {
    expect(onError).toHaveBeenCalledWith("only the host can do that");
  });
});

it("stays quiet when someone else ended it first", async () => {
  mockFetch(() => json({ error: "that can't be done right now" }, 409));
  const onError = vi.fn();
  render(<EndGame roomId="abcd23" hostGone onError={onError} />);
  await userEvent.click(screen.getByRole("button", { name: "End game" }));
  const end = screen.getByRole("button", { name: "End it for everyone" });
  await userEvent.click(end);
  await vi.waitFor(() => {
    expect(end).toHaveProperty("disabled", false);
  });
  expect(onError).not.toHaveBeenCalled();
});
