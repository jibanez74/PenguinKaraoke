import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { WinBanner } from "./WinBanner";

it("names the winner, gives the final score and offers another game", async () => {
  const again = vi.fn();
  render(<WinBanner winner="José" names={["José", "Raissa"]} scores={[15, 12]} buttonRef={null} onPlayAgain={again} />);
  expect(screen.getByRole("heading").textContent).toBe("José wins!");
  expect(screen.getByText(/^Final score/).textContent).toBe("Final score: José 15, Raissa 12");
  await userEvent.click(screen.getByRole("button", { name: "Play again" }));
  expect(again).toHaveBeenCalledOnce();
});
