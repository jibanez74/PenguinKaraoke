import { audit, expect, mockLeaderboard, player, test } from "./fixtures.ts";

const PAGES = [
  { link: "Home", path: "/", heading: "Sing the word" },
  { link: "Rooms", path: "/rooms", heading: "Rooms" },
  { link: "Leaderboard", path: "/leaderboard", heading: "Leaderboard" },
  { link: "About", path: "/about", heading: "About the game" },
];

for (const { name, viewport, scheme } of [
  { name: "phone, light", viewport: { width: 390, height: 844 }, scheme: "light" },
  { name: "laptop, dark", viewport: { width: 1280, height: 900 }, scheme: "dark" },
] as const) {
  test(`the menu reaches every page (${name}), accessible on each`, async ({ browser }) => {
    const { page, context } = await player(browser, "jose@tail.net", "José");
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: scheme });
    await mockLeaderboard(page);
    await page.goto("/");
    const menu = page.getByRole("navigation", { name: "Main" });

    if (viewport.width < 768) {
      const box = await menu.boundingBox();
      expect(box && Math.round(box.y + box.height)).toBe(viewport.height);
    }

    for (const p of PAGES) {
      await menu.getByRole("link", { name: p.link }).click();
      await expect(page).toHaveURL(p.path);
      await expect(page.getByRole("heading", { level: 1, name: p.heading })).toBeVisible();
      await expect(menu.getByRole("link", { name: p.link })).toHaveAttribute("aria-current", "page");
      if (p.link === "Leaderboard") await expect(page.getByRole("heading", { name: "Standings" })).toBeVisible();
      await audit(page, `${p.link} (${name})`);
    }

    await menu.getByRole("link", { name: "Leaderboard" }).click();
    await page.getByRole("radio", { name: "All time" }).check();
    await expect(page.getByRole("row", { name: /Bea/ })).toBeVisible();
    await audit(page, `Leaderboard, all time (${name})`);
    await context.close();
  });
}

test("the home page's buttons lead to the two ways to play", async ({ browser }) => {
  const { page, context } = await player(browser, "jose@tail.net", "José");
  await page.goto("/");
  await page.getByRole("link", { name: "Play with friends" }).click();
  await expect(page.getByRole("heading", { name: "Start a room" })).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "Play on one phone" }).click();
  await expect(page.getByRole("button", { name: "Draw a card" })).toBeVisible();
  await context.close();
});
