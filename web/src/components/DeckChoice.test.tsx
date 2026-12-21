import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DeckChoice } from "./DeckChoice";

it("offers the shared decks or any language mix, and reports the choice", async () => {
  const onChange = vi.fn();
  const { rerender } = render(<DeckChoice id="d" label="Words on your turns" value={null} shared={["en", "es"]} sharedName="Same as the room" onChange={onChange} />);
  const select = screen.getByLabelText("Words on your turns");
  expect(select).toHaveProperty("value", "shared");
  expect(screen.getByRole("option", { name: "Same as the room (English + Español)" })).toBeDefined();
  expect(screen.getAllByRole("option")).toHaveLength(8);

  await userEvent.selectOptions(select, "Português only");
  expect(onChange).toHaveBeenLastCalledWith(["pt"]);

  rerender(<DeckChoice id="d" label="Words on your turns" value={["pt", "en"]} shared={["en"]} sharedName="Same as the room" onChange={onChange} />);
  expect(select).toHaveProperty("value", "en,pt");
  await userEvent.selectOptions(select, "Same as the room (English only)");
  expect(onChange).toHaveBeenLastCalledWith(null);
});
