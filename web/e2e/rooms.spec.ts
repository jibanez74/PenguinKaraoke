import { audit, expect, player, test, trackScreenLock, watchErrors } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

test("error pages: not found, room gone, signed out, unknown API", async ({ browser, request }) => {
  const { page } = await player(browser, "jose@tail.net", "José");
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "We couldn't find that page", level: 1 })).toBeVisible();
  await audit(page, "not found");
  await page.goto("/room/zzzzzz");
  await expect(page.getByRole("heading", { name: "This room is gone", level: 1 })).toBeVisible();
  await audit(page, "room gone");

  const stranger = await browser.newPage();
  watchErrors(stranger, "stranger");
  await stranger.goto("/rooms");
  await expect(stranger.getByRole("heading", { name: "Sign in with Tailscale", level: 2 })).toBeVisible();
  await audit(stranger, "rooms, signed out");
  await stranger.goto("/room/zzzzzz");
  await expect(stranger.getByRole("heading", { name: "Sign in with Tailscale", level: 1 })).toBeVisible();
  await audit(stranger, "room, signed out");

  const api = await request.get("/api/no-such-thing");
  expect(api.status()).toBe(404);
  expect(api.headers()["content-type"]).toContain("json");
});

test("the leaderboard says so before anyone has finished a game", async ({ browser }) => {
  const { page } = await player(browser, "jose@tail.net", "José");
  // Not the real answer: when CI retries this file, the database already has a game.
  const board = { standings: [], highlights: {} };
  await page.route("**/api/leaderboard?*", (r) => r.fulfill({ json: { month: board, all: board, recent: [] } }));
  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: "No finished games yet" })).toBeVisible();
  await audit(page, "leaderboard, no games");
});

test("a room from dashboard to verdicts, with a dropped player", async ({ browser }) => {
  test.setTimeout(150_000);
  const jose = (await player(browser, "jose@tail.net", "José")).page;
  const raissa = (await player(browser, "raissa@tail.net", "Raissa")).page;
  const ana = await player(browser, "ana@tail.net", "Ana");
  const leo = (await player(browser, "leo@tail.net", "Leo")).page;
  const raissaScreenOn = await trackScreenLock(raissa);
  const leoScreenOn = await trackScreenLock(leo);
  let roomUrl = "";

  await test.step("signed in by Tailscale identity; new rooms appear live on the Rooms page", async () => {
    await jose.goto("/rooms");
    await raissa.goto("/rooms");
    await expect(jose.getByText("Signed in as José")).toBeAttached();
    await audit(jose, "rooms");
    await jose.getByLabel("Room name").fill("Friday karaoke");
    await jose.getByRole("button", { name: "Create room" }).click();
    await expect(jose.getByRole("heading", { name: "Friday karaoke", level: 1 })).toBeVisible();
    roomUrl = jose.url();
    await expect(raissa.getByRole("heading", { name: "Friday karaoke" })).toBeVisible();
    await expect(jose.getByRole("status").filter({ hasText: "Waiting for players" })).toBeVisible();
    await expect(jose.getByRole("button", { name: "Start the game" })).toHaveAttribute("aria-disabled", "true");
    await audit(jose, "lobby, host alone");
  });

  await test.step("one tap joins from the Rooms page; the invite link asks first; only the host sets rules", async () => {
    await raissa.getByRole("button", { name: "Join Friday karaoke, hosted by José" }).click();
    await expect(raissa.getByRole("status").filter({ hasText: "You're in" })).toBeVisible();
    await ana.page.goto(roomUrl);
    await expect(ana.page.getByRole("status").filter({ hasText: "Join to play" })).toBeVisible();
    await audit(ana.page, "lobby, not joined yet");
    await ana.page.getByRole("button", { name: "Join this room" }).click();
    await expect(jose.getByRole("heading", { name: "Players (3)" })).toBeVisible();
    await expect(jose.getByRole("status").filter({ hasText: "Ready when you are" })).toBeVisible();
    await expect(jose.getByRole("button", { name: "Start the game" })).not.toHaveAttribute("aria-disabled", "true");
    await audit(jose, "lobby, host");
    await audit(raissa, "lobby, guest");
    await expect(raissa.getByLabel("Time per card")).toHaveCount(0);
    await jose.getByLabel("Time per card").selectOption("30");
    await expect(raissa.getByText("30 seconds")).toBeVisible();
    await raissa.getByLabel("Words on your turns").selectOption({ label: "Português only" });
    await expect(jose.getByText("words: Português only")).toBeVisible();
  });

  await test.step("the room locks at start: a late arrival can watch, not join", async () => {
    expect(await raissaScreenOn()).toBe(false);
    await jose.getByRole("button", { name: "Start the game" }).click();
    await expect(raissa.getByText("Game on, room locked")).toBeVisible();
    await expect.poll(raissaScreenOn, { message: "a player's screen stays on during the game" }).toBe(true);
    await leo.goto(roomUrl);
    await expect(leo.getByText("you're watching")).toBeVisible();
    await expect(leo.getByRole("button", { name: "Join this room" })).toHaveCount(0);
    expect(await leoScreenOn(), "a watcher's screen can sleep").toBe(false);
  });

  await test.step("turns pass in order, each in the singer's languages; everyone hears the verdict", async () => {
    for (const [singer, other, lang] of [
      [jose, raissa, "English"],
      [raissa, jose, "Português"],
    ] as const) {
      const doneButton = singer.getByRole("button", { name: "Done, judge me" });
      await expect(doneButton).toBeVisible({ timeout: 25_000 }); // the last verdict stays up for 16 seconds
      await expect(other.locator("[class*=_lang_]").first()).toContainText(lang);
      await audit(singer, "singing");
      await singer.waitForTimeout(1200);
      await doneButton.click();
      await expect(other.getByRole("region", { name: "The judge's verdict" })).toBeVisible();
    }
    await audit(jose, "verdict");
  });

  await test.step("a player who drops off stays in and gets a miss", async () => {
    await ana.context.close();
    await expect(jose.getByText("Offline")).toBeVisible();
    await expect(jose.getByText("Ana dropped off, so this turn is a miss.")).toBeVisible({ timeout: 60_000 });
    await expect(jose.getByRole("button", { name: "Done, judge me" })).toBeVisible({ timeout: 15_000 });
  });

  await test.step("the host can end the game early, which unlocks the room", async () => {
    await expect(raissa.getByRole("button", { name: "End game" })).toHaveCount(0);
    await jose.getByRole("button", { name: "End game" }).click();
    await audit(jose, "ending the game");
    await jose.getByRole("button", { name: "End it for everyone" }).click();
    await expect(jose.getByRole("button", { name: "Play again" })).toBeVisible();
    await expect(raissa.getByRole("button", { name: "Leave room" })).toBeVisible();
  });

  await test.step("the host can take out the player who left, whose score stays in the results", async () => {
    await expect(raissa.getByRole("button", { name: "Remove Ana" })).toHaveCount(0);
    await audit(jose, "game over, a player offline");
    await jose.getByRole("button", { name: "Remove Ana" }).click();
    await expect(raissa.getByRole("heading", { name: "Players (2)" })).toBeVisible();
    await expect(raissa.getByRole("list", { name: "Final scores" }).getByRole("listitem")).toHaveCount(3);
  });

  await test.step("the finished game is on the leaderboard, for signed-in players only", async () => {
    await raissa.goto("/leaderboard");
    await expect(raissa.getByRole("row")).toHaveCount(4); // the heading and three players
    await expect(raissa.getByRole("row", { name: /Raissa/ })).toContainText("100%");
    await expect(raissa.getByRole("listitem").filter({ hasText: "Friday karaoke" }).first()).toContainText("Ana 0");
    await expect(raissa.getByText(/Someone\. Sung \d+ times/)).toBeVisible();
    await audit(raissa, "leaderboard after a real game");
    const stranger = await browser.newPage();
    await stranger.goto("/leaderboard");
    await expect(stranger.getByRole("heading", { name: "Sign in with Tailscale" })).toBeVisible();
    await audit(stranger, "leaderboard, signed out");
  });
});
