import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

interface AxeViolation {
  id: string;
  nodes: { target: string[] }[];
}

/** Runs axe-core (WCAG 2.2 AA plus best practices) and fails on any violation. */
export async function audit(page: Page, screen: string) {
  // Check the settled screen: mid-transition colours are briefly in between, and a slow machine can land on them.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  await page.waitForTimeout(150);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  const violations = await page.evaluate(
    (tags) =>
      (window as unknown as { axe: { run: (d: Document, o: object) => Promise<{ violations: AxeViolation[] }> } }).axe
        .run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] })
        .then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)),
    WCAG,
  );
  expect.soft(violations, `accessibility of "${screen}"`).toEqual([]);
}

/** Fails the test on any uncaught error in the page. */
export function watchErrors(page: Page, who = "page") {
  page.on("pageerror", (e) => {
    expect.soft(e.message, `uncaught error in ${who}`).toBe("");
  });
}

export interface Player {
  page: Page;
  context: BrowserContext;
}

/** A browser of its own, signed in through the test identity header (rooms server only). */
export async function player(browser: Browser, login: string, name: string): Promise<Player> {
  const context = await browser.newContext({ extraHTTPHeaders: { "X-Dev-User": `${login}|${name}` } });
  const page = await context.newPage();
  watchErrors(page, name);
  return { page, context };
}

/** Swaps in a screen lock the test can see: whether the page is holding the screen on right now. */
export async function trackScreenLock(page: Page) {
  await page.addInitScript(() => {
    const state = { held: false };
    Object.assign(window, { screenLock: state });
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: () => {
          state.held = true;
          const lock = {
            released: false,
            release: () => {
              lock.released = true;
              state.held = false;
              return Promise.resolve();
            },
          };
          return Promise.resolve(lock);
        },
      },
    });
  });
  return () => page.evaluate(() => (window as unknown as { screenLock: { held: boolean } }).screenLock.held);
}

export const verdict = {
  heard: "Love is in the air, everywhere I look around",
  song: "Love Is in the Air",
  artist: "John Paul Young",
  sang: true,
  full_line: true,
  word_found: true,
  real_song: true,
  lyrics_match: true,
  pass: true,
  say: "Three points! Love Is in the Air, and so is your vibrato.",
};

/** Fakes the one-device game's API in the page, with a judge that takes a moment. */
export async function mockApi(page: Page, { judge = true } = {}) {
  await page.route("**/api/health", (r) => r.fulfill({ json: { judge, tts: false, model: "mock" } }));
  await page.route("**/api/judge", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.fulfill({ json: verdict });
  });
  await page.route("**/api/speak", (r) => r.fulfill({ status: 502, json: { error: "off in tests" } }));
  await page.route("**/api/rate", async (r) => {
    await new Promise((ok) => setTimeout(ok, 600));
    const { words } = r.request().postDataJSON() as { words: string[] };
    await r.fulfill({ json: { ratings: words.map((word, i) => ({ word, points: (i % 3) + 1 })) } });
  });
}

/** A busy leaderboard, so every part of the page is there to check. */
export async function mockLeaderboard(page: Page) {
  const standing = (id: number, name: string, wins: number, points: number) => ({ id, name, games: 14, wins, points, sung: 90, passed: 60 + points / 10, bestStreak: 5 });
  const standings = [standing(1, "Raissa", 7, 168), standing(2, "José", 5, 151), standing(3, "Ana", 2, 88), standing(4, "Leo", 0, 61)];
  const highlights = {
    song: { song: "Garota de Ipanema", artist: "Tom Jobim", lang: "pt", times: 6 },
    word: { word: "paraquedas", lang: "pt", points: 3, player: "Raissa" },
    streak: { turns: 9, player: "Raissa", ended: Date.UTC(2026, 11, 19, 12) },
    deck: { lang: "es", percent: 41 },
  };
  const recent = [
    { id: 2, room: "Friday karaoke", ended: Date.UTC(2026, 11, 26, 12), winner: "Raissa", scores: [{ name: "Raissa", points: 15 }, { name: "José", points: 13 }] },
    { id: 1, room: "Sunday rematch", ended: Date.UTC(2026, 11, 20, 12), winner: null, scores: [{ name: "José", points: 12 }, { name: "Raissa", points: 12 }] },
  ];
  await page.route("**/api/leaderboard?*", (r) =>
    r.fulfill({ json: { month: { standings, highlights }, all: { standings: [...standings, standing(5, "Bea", 0, 39)], highlights }, recent } }),
  );
}

export const test = base.extend({
  page: async ({ page }, use) => {
    watchErrors(page);
    await use(page);
  },
});

export { expect };
