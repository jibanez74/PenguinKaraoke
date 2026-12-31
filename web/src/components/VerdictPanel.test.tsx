import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Verdict } from "../api";
import { verdict } from "../test/verdict";
import { VerdictPanel } from "./VerdictPanel";

const checksShown = (over: Partial<Verdict> = {}) => {
  render(<VerdictPanel verdict={{ ...verdict, ...over }} passed={false} overruledNote="" sayLang="en" />);
  const list = screen.getByRole("list", { name: "What the judge checked" });
  return within(list).getAllByRole("listitem").map((item) => item.textContent);
};

it("lists every rule the singer met", () => {
  expect(checksShown()).toEqual(["Sang it", "Full line", "Exact word", "Real song", "Right lyrics"]);
});

it.each([
  ["sang", "Didn't really sing"],
  ["full_line", "Not a full line"],
  ["word_found", "Exact word not heard"],
  ["real_song", "Not a song the judge knows"],
  ["lyrics_match", "Lyrics not right"],
] as const)("says so when the singer misses %s", (rule, label) => {
  expect(checksShown({ [rule]: false })).toContain(label);
});
