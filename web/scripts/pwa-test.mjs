// End-to-end test of the installable app: service worker, Chrome's install
// checks, the install button, iPhone steps, offline play and updates.
// Starts the Go server on its own port with a development sign-in.
//
// Usage: npm run build && npm run e2e:pwa   (CHROME_PATH=... if Playwright's Chromium isn't installed)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const repo = new URL("../../", import.meta.url).pathname;
const swPath = new URL("../dist/sw.js", import.meta.url).pathname;

const port = 19080 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${String(port)}`;
const server = spawn("go", ["run", "./cmd/server"], {
  cwd: repo,
  // From disk, not the compiled-in copy: the update test rewrites dist/sw.js.
  env: { ...process.env, ADDR: `127.0.0.1:${String(port)}`, DEV_USER: "jose", STATIC_DIR: "web/dist" },
  stdio: ["ignore", "ignore", "pipe"],
  // Its own process group, so stopping it also stops the server `go run` started.
  detached: true,
});
const stopServer = () => {
  try {
    process.kill(-server.pid);
  } catch {
    /* already gone */
  }
};
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(base + "/api/health")).ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 500));
}

const ok = (msg) => console.log("✓ " + msg);
async function audit(page, label) {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  const v = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }).then((r) => r.violations.map((x) => x.id)), TAGS);
  if (v.length) throw new Error(`accessibility, ${label}: ${v.join(", ")}`);
  ok(`accessibility, ${label}`);
}

const sw = readFileSync(swPath, "utf8");
const chrome = { executablePath: process.env.CHROME_PATH || undefined };
// A real (non-incognito) profile, as Chrome only offers to install from one.
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "pwa-")), { ...chrome, viewport: { width: 412, height: 915 } });
const browser = await chromium.launch(chrome);
try {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(base + "/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.getByRole("heading", { name: "Start a room" }).waitFor();
  const [cacheName, count] = await page.evaluate(async () => {
    const [k] = await caches.keys();
    return [k, (await (await caches.open(k)).keys()).length];
  });
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) throw new Error("the service worker doesn't control the page");
  ok(`service worker running; ${cacheName} holds ${String(count)} files`);

  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  const manifest = await cdp.send("Page.getAppManifest");
  if (installabilityErrors.length || manifest.errors.length) throw new Error(JSON.stringify({ installabilityErrors, errors: manifest.errors }));
  ok("Chrome says it's installable; the manifest has no errors");

  // Headless Chrome never fires its install prompt by itself, so stand one in.
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    window.prompted = 0;
    e.prompt = async () => {
      window.prompted++;
    };
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    dispatchEvent(e);
  });
  const installButton = page.getByRole("button", { name: "Install the app" });
  await expect(installButton).toBeVisible();
  await audit(page, "dashboard with the install button");
  await installButton.click();
  await expect(installButton).toBeHidden();
  if ((await page.evaluate(() => window.prompted)) !== 1) throw new Error("the install dialog didn't open");
  ok("the install button opens the browser's install dialog, then goes away");

  await ctx.setOffline(true);
  await page.goto(base + "/local");
  await page.getByRole("button", { name: "Draw a card" }).click();
  await page.getByRole("button", { name: "Missed" }).click();
  ok("offline: the one-phone game opens and deals cards");
  await page.goto(base + "/");
  await expect(page.getByRole("heading", { name: /You're offline|Can't reach the game server/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in with Tailscale" })).toHaveCount(0);
  await audit(page, "dashboard offline");
  ok("offline: the dashboard says rooms need a connection, not that you should sign in");
  await ctx.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Start a room" })).toBeVisible({ timeout: 10000 });
  ok("back online: Try again signs you in without reloading");

  // Publish a "new version": same worker, new cache name.
  const version = /"([0-9a-f]{12})"/.exec(sw)?.[1];
  if (!version) throw new Error("no version in sw.js");
  writeFileSync(swPath, sw.replace(version, "0123456789ab"));
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  const update = page.getByRole("button", { name: "Update now" });
  await expect(update).toBeVisible({ timeout: 15000 });
  await audit(page, "update banner");
  await Promise.all([page.waitForEvent("framenavigated"), update.click()]);
  await page.getByRole("heading", { name: "Start a room" }).waitFor();
  await expect(update).toHaveCount(0);
  const keys = await page.evaluate(() => caches.keys());
  if (keys.join() !== "sing-the-word-0123456789ab") throw new Error(`caches after the update: ${keys.join()}`);
  ok("a new version shows Update now; tapping it reloads onto it and clears the old files");
  if (errors.length) throw new Error(errors.join("\n"));

  // Safari has no install prompt: the panel explains Share, Add to Home Screen.
  const iphone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  });
  const ios = await iphone.newPage();
  await ios.goto(base + "/");
  await expect(ios.getByText("tap the Share button, then")).toBeVisible();
  ok("iPhone: explains Share, then Add to Home Screen");
  console.log("Installable app test passed.");
} catch (e) {
  console.log("✗ " + (e instanceof Error ? e.message : String(e)));
  process.exitCode = 1;
} finally {
  writeFileSync(swPath, sw);
  await ctx.close();
  await browser.close();
  stopServer();
}
process.exit(process.exitCode ?? 0);
