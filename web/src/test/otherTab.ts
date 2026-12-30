import { act } from "@testing-library/react";

/** Another tab saves `value`. */
export const savedElsewhere = (key: string, value: object) => {
  act(() => {
    localStorage.setItem(key, JSON.stringify(value));
    dispatchEvent(new StorageEvent("storage", { key }));
  });
};

/** Where the one-device game is saved. */
export const GAME_KEY = "singword.game.v1";
