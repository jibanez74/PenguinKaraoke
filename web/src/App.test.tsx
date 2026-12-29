import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "./App";
import { Recorder } from "./recorder";
import { json, mockFetch } from "./test/fetch";

it.each([
  ["stays off if you leave while a card is being picked", true, 0],
  ["turns on once the card is picked", false, 1],
])("the mic %s", async (_, leave, starts) => {
  vi.useFakeTimers();
  try {
    mockFetch(() => json({ judge: true, tts: false, model: "m" }));
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.spyOn(Recorder, "supported").mockReturnValue(true);
    const start = vi.spyOn(Recorder.prototype, "start").mockResolvedValue(true);
    const { unmount } = render(<App />);
    await act(() => vi.advanceTimersByTimeAsync(10));
    fireEvent.click(screen.getByRole("button", { name: "Draw a card" }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(start).not.toHaveBeenCalled();
    if (leave) unmount();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(start).toHaveBeenCalledTimes(starts);
  } finally {
    vi.useRealTimers();
  }
});
