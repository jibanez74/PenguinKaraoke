import { audit, expect, mockApi, test, trackScreenLock } from "./fixtures.ts";

for (const { scheme, viewport } of [
  { scheme: "light", viewport: { width: 390, height: 844 } },
  { scheme: "dark", viewport: { width: 1280, height: 900 } },
] as const) {
  test.describe(`${scheme} mode, ${String(viewport.width)}px`, () => {
    test.use({ colorScheme: scheme, viewport });

    test("a whole game by keyboard, accessible at every step", async ({ page }) => {
      test.setTimeout(90_000);
      await mockApi(page);
      const screenOn = await trackScreenLock(page);
      await page.goto("/local");
      const draw = page.getByRole("button", { name: "Draw a card" });
      const done = page.getByRole("button", { name: "Done, judge me" });
      const next = page.getByRole("button", { name: "Next turn" });

      await test.step("setup, with your own words rated by the judge", async () => {
        await expect(draw).toBeVisible();
        await audit(page, "start screen");
        await page.getByLabel("Your own words").fill("parachute, mofongo, sol");
        await page.getByRole("button", { name: "Add", exact: true }).click();
        await audit(page, "words being rated");
        await expect(page.getByRole("button", { name: "Remove sol" })).toBeVisible();
        await audit(page, "setup with your own words");
      });

      await test.step("Space draws; focus follows the turn; the screen stays on during it", async () => {
        expect(await screenOn()).toBe(false);
        await draw.focus();
        await page.keyboard.press("Space");
        await audit(page, "picking a card");
        await expect(done).toBeFocused({ timeout: 10_000 });
        expect(await screenOn()).toBe(true);
        await audit(page, "singing");
        await page.getByRole("button", { name: "Pause" }).click();
        await audit(page, "paused");
        await page.getByRole("button", { name: "Resume" }).click();
      });

      await test.step("the judge rules; the players can overrule", async () => {
        await done.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("button", { name: /Skip the judge/ })).toBeVisible();
        await audit(page, "judge deciding");
        await expect(next).toBeFocused({ timeout: 10_000 });
        await expect(page.getByText("Love Is in the Air, John Paul Young")).toBeVisible();
        await audit(page, "verdict");
        await page.getByRole("button", { name: /Overrule/ }).click();
        await audit(page, "verdict, overruled");
        await next.click();
        await expect(draw).toBeFocused();
        await expect.poll(screenOn).toBe(false);
      });

      await test.step("without the judge, the players judge, to a win", async () => {
        await page.getByLabel("Judge listens and rules").uncheck();
        await page.getByLabel("Play to").selectOption("10");
        const playAgain = page.getByRole("button", { name: "Play again" });
        for (let i = 0; i < 30; i++) {
          await expect(draw.or(playAgain)).toBeVisible();
          if (await playAgain.isVisible()) break;
          await draw.click();
          const sang = page.getByRole("button", { name: /^Sang it/ });
          await expect(sang).toBeVisible();
          if (i === 0) await audit(page, "players judging");
          await sang.click();
        }
        await expect(playAgain).toBeFocused();
        await audit(page, "game won");
      });
    });
  });
}

test("the score survives a refresh", async ({ page }) => {
  await mockApi(page, { judge: false });
  await page.goto("/local");
  await page.getByRole("button", { name: "Draw a card" }).click();
  await page.getByRole("button", { name: /^Sang it/ }).click();
  const scores = page.getByRole("region", { name: "Scores" });
  const before = (await scores.textContent()) ?? "";
  await page.reload();
  await expect(scores).toHaveText(before);
});

test("when the judge is busy, the players decide that turn", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/judge", (r) =>
    r.fulfill({ status: 429, headers: { "Retry-After": "8" }, json: { error: "too many judging requests from you just now, so try again in 8 seconds" } }),
  );
  await page.goto("/local");
  await page.getByRole("button", { name: "Draw a card" }).click();
  const done = page.getByRole("button", { name: "Done, judge me" });
  await expect(done).toBeVisible();
  await page.waitForTimeout(1200);
  await done.click();
  await expect(page.getByRole("main").getByText("The judge couldn't rule: too many judging requests from you just now, so try again in 8 seconds. You two decide this one.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sang it/ })).toBeVisible();
  await audit(page, "judge busy, players decide");
});

test.describe("before the title's font arrives", () => {
  test.use({ serviceWorkers: "block" }); // its requests can't be held back

  test("the page is laid out as it will be after", async ({ page }) => {
    await mockApi(page);
    let release: () => void = () => undefined;
    const released = new Promise<void>((ok) => (release = ok));
    await page.route(/shrikhand-.*\.woff2/, async (r) => {
      await released;
      await r.continue();
    });
    await page.goto("/local", { waitUntil: "commit" }); // "load" can wait for the font
    const main = page.getByRole("main");
    await expect(main).toBeVisible();
    const top = () => main.evaluate((el) => el.getBoundingClientRect().top);
    const before = await top();
    expect(await page.evaluate(() => document.fonts.check("32px Shrikhand"))).toBe(false);
    release();
    await page.evaluate(() => document.fonts.ready);
    expect(Math.abs((await top()) - before)).toBeLessThan(5);
  });
});
