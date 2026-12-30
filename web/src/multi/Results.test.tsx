import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { jose, raissa, roomView } from "../test/rooms";
import { Results } from "./Results";

const finished = (winner?: string) => {
  const room = roomView({ phase: "finished", winner });
  return { ...room, players: room.players.map((p, i) => ({ ...p, score: i === 0 ? 1 : 3 })) };
};

it("names the winner and lists the scores, highest first", () => {
  render(<Results room={finished(raissa.login)} />);
  expect(screen.getByRole("heading").textContent).toBe("Raissa wins!");
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([`${raissa.name}3 points`, `${jose.name}1 point`]);
});

it("says so when nobody won", () => {
  render(<Results room={finished()} />);
  expect(screen.getByRole("heading").textContent).toBe("Game over, no winner");
});
