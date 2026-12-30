import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { audit, expect, test, watchErrors } from "./fixtures.ts";
import { INSTALLABLE_DIST } from "./ports.ts";

test("installs, works offline and updates only when asked", async ({ baseURL, launchOptions }) => {
  // Chrome only offers to install from a real (non-incognito) profile.
  const context = await chromium.launchPersistentContext(test.info().outputPath("profile"), { ...launchOptions, baseURL, viewport: { width: 412, height: 915 } });
  const page = context.pages()[0] ?? (await context.newPage());
  watchErrors(page);
  const swPath = INSTALLABLE_DIST + "sw.js";
  const sw = readFileSync(swPath, "utf8");

  try {
    await test.step("the service worker takes over and saves the app", async () => {
      await page.goto("/rooms");
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Start a room" })).toBeVisible();
      expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      expect(await page.evaluate(async () => (await (await caches.open((await caches.keys())[0] ?? "")).keys()).length)).toBeGreaterThan(20);
    });

    await test.step("Chrome finds it installable; our button opens its dialog", async () => {
      const cdp = await context.newCDPSession(page);
      expect((await cdp.send("Page.getInstallabilityErrors")).installabilityErrors).toEqual([]);
      expect((await cdp.send("Page.getAppManifest")).errors).toEqual([]);
      // Through the menu, not a reload: a reload lets Chrome replace the stand-in prompt below with its own.
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Sing the word" })).toBeVisible();
      // Headless Chrome never fires its install prompt by itself, so stand one in.
      await page.evaluate(() => {
        const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
          prompt: () => {
            (window as unknown as { prompted: boolean }).prompted = true;
            return Promise.resolve();
          },
          userChoice: Promise.resolve({ outcome: "accepted" }),
        });
        dispatchEvent(e);
      });
      const install = page.getByRole("button", { name: "Install the app" });
      await expect(install).toBeVisible();
      await audit(page, "welcome page with the install button");
      await install.click();
      await expect(install).toBeHidden();
      expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
    });

    await test.step("offline: the one-phone game plays; the Rooms page says rooms need a connection", async () => {
      await context.setOffline(true);
      await page.goto("/local");
      await page.getByRole("button", { name: "Draw a card" }).click();
      await page.getByRole("button", { name: "Missed" }).click();
      await page.goto("/rooms");
      await expect(page.getByRole("heading", { name: /You're offline|Can't reach the game server/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Sign in with Tailscale" })).toHaveCount(0);
      await audit(page, "rooms offline");
      await context.setOffline(false);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("heading", { name: "Start a room" })).toBeVisible();
    });

    await test.step("the server answers with an error: the one-phone game still opens", async () => {
      const index = INSTALLABLE_DIST + "index.html";
      renameSync(index, index + ".away");
      try {
        await page.goto("/local");
        await expect(page.getByRole("button", { name: "Draw a card" })).toBeVisible();
      } finally {
        renameSync(index + ".away", index);
      }
      await page.goto("/rooms");
    });

    await test.step("a new version waits for Update now, then replaces the old files", async () => {
      const version = /"([0-9a-f]{12})"/.exec(sw)?.[1] ?? "";
      expect(version).not.toBe("");
      writeFileSync(swPath, sw.replace(version, "0123456789ab"));
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()));
      const update = page.getByRole("button", { name: "Update now" });
      await expect(update).toBeVisible({ timeout: 15_000 });
      await audit(page, "update banner");
      // The new version's home page loads files that only its own cache has, so the old one mustn't keep it.
      const savedHome = () => page.evaluate(async () => (await (await caches.open((await caches.keys()).find((k) => !k.endsWith("0123456789ab")) ?? "")).match("/"))?.text());
      const before = await savedHome();
      const index = INSTALLABLE_DIST + "index.html";
      const html = readFileSync(index, "utf8");
      writeFileSync(index, html.replace("</body>", "<!-- new version --></body>"));
      try {
        await page.goto("/");
        expect(await page.content()).toContain("new version");
        expect(await savedHome()).toBe(before);
      } finally {
        writeFileSync(index, html);
      }
      await page.goto("/rooms");
      await Promise.all([page.waitForEvent("framenavigated"), update.click()]);
      await expect(page.getByRole("heading", { name: "Start a room" })).toBeVisible();
      await expect(update).toHaveCount(0);
      expect(await page.evaluate(() => caches.keys())).toEqual(["sing-the-word-0123456789ab"]);
    });
  } finally {
    writeFileSync(swPath, sw);
    await context.close();
  }
});

test.describe("on an iPhone", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1" });

  test("explains Share, then Add to Home Screen", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("tap the Share button, then")).toBeVisible();
  });
});
