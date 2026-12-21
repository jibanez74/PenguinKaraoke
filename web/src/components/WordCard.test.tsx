import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { WordCard } from "./WordCard";

const card = (over: Partial<Parameters<typeof WordCard>[0]> = {}) => (
  <WordCard faceUp shuffling={false} word="saudade" lang="pt" pts={1} secondsLeft={65} timeFraction={0.5} recording="on" stamp="" result={null} onBackClick={() => undefined} {...over} />
);

it("shows the word in its language, its value, the clock and the recording state", () => {
  render(card());
  const word = screen.getByText("saudade");
  expect(word.getAttribute("lang")).toBe("pt-BR");
  expect(word.getAttribute("data-size")).toBe("xs");
  expect(screen.getByText("point")).toBeDefined();
  expect(screen.getByText(/Time left/).parentElement?.textContent).toBe("Time left: 1:05");
  expect(screen.getByText("Recording")).toBeDefined();
  expect(screen.getByRole("progressbar", { name: "Time left" })).toBeDefined();
});

it("reads plain seconds under a minute, and sizes long words down", () => {
  render(card({ word: "paralelepípedo", secondsLeft: 9, pts: 3 }));
  expect(screen.getByText(/Time left/).parentElement?.textContent).toBe("Time left: 9 seconds");
  expect(screen.getByText("paralelepípedo").getAttribute("data-size")).toBe("l");
  expect(screen.getByText("points")).toBeDefined();
});

it("hides the face from screen readers, and keyboards, while it's face down", () => {
  const { rerender } = render(card({ faceUp: false }));
  const front = () => screen.getByText("saudade").closest("[aria-hidden]");
  expect(front()?.getAttribute("aria-hidden")).toBe("true");
  expect(front()?.hasAttribute("inert")).toBe(true);
  rerender(card());
  expect(front()?.getAttribute("aria-hidden")).toBe("false");
  expect(front()?.hasAttribute("inert")).toBe(false);
});
