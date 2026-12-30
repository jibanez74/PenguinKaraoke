import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { GameSetup } from "./components/GameSetup";
import { DEFAULT_SETTINGS } from "./game";
import { Lobby } from "./multi/Lobby";
import { Recorder } from "./recorder";
import { jose, roomView } from "./test/rooms";

const noop = vi.fn();
const setup = () => (
  <GameSetup settings={DEFAULT_SETTINGS} set={noop} judgeAvailable judgeUsable micProblem="" customList={[]} onAddWords={noop} onCyclePoints={noop} onRemoveWord={noop} onTestSound={noop} />
);
const lobby = () => <Lobby room={roomView()} user={jose} recorder={new Recorder()} onError={noop} onLeft={noop} />;

it.each([
  ["the one-device game", setup],
  ["a room's host", lobby],
])("offers %s the same rules, in words", (_, ui) => {
  render(ui());
  const options = (label: string) => [...screen.getByLabelText<HTMLSelectElement>(label).options].map((o) => [o.value, o.text]);
  expect(options("Time per card")).toEqual([["30", "30 seconds"], ["45", "45 seconds"], ["60", "1 minute"], ["90", "90 seconds"], ["120", "2 minutes"]]);
  expect(options("Play to")).toEqual([["10", "10 points"], ["15", "15 points"], ["20", "20 points"], ["30", "30 points"], ["0", "No limit"]]);
  expect(options("Judge speaks in")).toEqual([["en", "English"], ["es", "Español"], ["pt", "Português"]]);
  expect(screen.getByLabelText("Português").closest("label")?.lang).toBe("pt-BR");
});
