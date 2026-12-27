import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import { CustomWords } from "./CustomWords";

it("never lists a new word twice while it's being rated, even when the list updates first", async () => {
  let finishRating: () => void = vi.fn();
  // Like the game's saved settings: a store outside React, which updates at once, not when the action ends.
  let saved: string[] = [];
  const listeners = new Set<() => void>();
  const setWords = (next: (w: string[]) => string[]) => {
    saved = next(saved);
    listeners.forEach((l) => {
      l();
    });
  };
  function Harness() {
    const words = useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      () => saved,
    );
    return (
      <CustomWords
        words={words}
        points={{}}
        judgeAvailable
        onAdd={(fresh) => {
          setWords((w) => [...w, ...fresh]);
          return new Promise<void>((done) => {
            finishRating = done;
          });
        }}
        onCyclePoints={vi.fn()}
        onRemove={vi.fn()}
      />
    );
  }
  render(<Harness />);
  await userEvent.type(screen.getByLabelText("Your own words"), "mofongo, sol");
  const add = screen.getByRole("button", { name: "Add" });
  await act(async () => {
    add.click();
    await new Promise((settle) => setTimeout(settle, 20));
  });
  expect(screen.getAllByRole("listitem").map((li) => li.textContent.split(/\d|…/)[0])).toEqual(["mofongo", "sol"]);
  expect(screen.getByRole("button", { name: "Rating…" })).toBeDefined();
  await act(async () => {
    finishRating();
    await Promise.resolve();
  });
  expect(screen.getAllByRole("button", { name: /^Remove / }).map((b) => b.textContent)).toHaveLength(2);
  expect(await screen.findByText("Added mofongo, sol.")).toBeDefined();
});
