import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ErrorState } from "./ErrorState";

it("is a page with its heading, code, a link and a button", async () => {
  const reload = vi.fn();
  render(
    <ErrorState word="Off-key" title="Something went wrong" code={500} focus actions={[{ label: "Reload", icon: "restart", to: reload }, { label: "Go to the rooms", icon: "players", to: "/" }]}>
      <p>Reloading usually fixes it.</p>
    </ErrorState>,
  );
  const heading = screen.getByRole("heading", { level: 1, name: "Something went wrong" });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByRole("region", { name: "Something went wrong" })).toBeDefined();
  expect(screen.getByText("Error 500")).toBeDefined();
  expect(screen.getByRole("link", { name: "Go to the rooms" }).getAttribute("href")).toBe("/");
  await userEvent.click(screen.getByRole("button", { name: "Reload" }));
  expect(reload).toHaveBeenCalledOnce();
});

it("is an h2 panel inside a page, without stealing focus", () => {
  render(
    <ErrorState compact word="Backstage" title="Sign in with Tailscale">
      <p>Open the .ts.net address.</p>
    </ErrorState>,
  );
  expect(screen.getByRole("heading", { level: 2, name: "Sign in with Tailscale" })).not.toBe(document.activeElement);
  expect(screen.queryByRole("button")).toBeNull();
});
