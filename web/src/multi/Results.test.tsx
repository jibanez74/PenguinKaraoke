import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ana, jose, raissa, roomView } from "../test/rooms";
import { Results } from "./Results";

/** A finished game between José and Raissa. Raissa has left since, and Ana has joined. */
const finished = (winner?: string) => {
  const { results } = roomView({ phase: "finished" });
  return roomView({ phase: "finished", winner, results: results?.map((p, i) => ({ ...p, score: i === 0 ? 1 : 3 })) }, [jose, ana]);
};

it("names the winner and lists the game's own scores, highest first, whoever is in the room now", () => {
  render(<Results room={finished(raissa.login)} />);
  expect(screen.getByRole("heading").textContent).toBe("Raissa wins!");
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([`${raissa.name}3 points`, `${jose.name}1 point`]);
});

it("says so when nobody won", () => {
  render(<Results room={finished()} />);
  expect(screen.getByRole("heading").textContent).toBe("Game over, no winner");
});
