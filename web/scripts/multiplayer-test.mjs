// End-to-end multiplayer test: four people with their own (simulated) Tailscale
// identities play a room in Chrome. Starts the Go server with a stand-in for the
// OpenAI API, so no key is needed.
//
// Usage: npm run build && npm run e2e   (CHROME_PATH=... if Playwright's Chromium isn't installed)
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const repo = new URL("../../", import.meta.url).pathname;

// Stand-in OpenAI: every singer passes.
const fakeOpenAI = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url.endsWith("/audio/speech")) {
      res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(Buffer.alloc(200));
      return;
    }
    const verdict = { heard: "la la", sang: true, word_found: true, real_song: true, song: "A Song", artist: "Someone", pass: true, say: "Points for you!" };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }] }));
  });
}).listen(0);
const port = 18080 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${String(port)}`;
const server = spawn("go", ["run", "./cmd/server"], {
  cwd: repo,
  env: { ...process.env, ADDR: `127.0.0.1:${String(port)}`, DEV_USER_HEADER: "on", OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://127.0.0.1:${String(fakeOpenAI.address().port)}/v1` },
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
    await fetch(base + "/api/rooms/events", { signal: AbortSignal.timeout(300) });
  } catch (e) {
    if (e.name === "TimeoutError") break; // server is up (the stream stays open)
  }
  await new Promise((r) => setTimeout(r, 500));
}

let failures = 0;
const ok = (msg) => console.log("✓ " + msg);
async function audit(page, label) {
  await page.waitForTimeout(200);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  const v = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }).then((r) => r.violations.map((x) => x.id)), TAGS);
  if (v.length) {
    failures++;
    console.log(`✗ accessibility, ${label}: ${v.join(", ")}`);
  } else ok(`accessibility, ${label}`);
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
async function person(login, name) {
  // Headless Chrome's tab crashes when injected headers meet a service worker,
  // so the worker is off here; scripts/pwa-test.mjs tests it on its own.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "X-Dev-User": `${login}|${name}` }, permissions: ["microphone"], serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => {
    failures++;
    console.log(`✗ [${name}] page error: ${e.message}`);
  });
  return { ctx, page };
}

try {
  const jose = (await person("jose@tail.net", "José")).page;
  const raissa = (await person("raissa@tail.net", "Raissa")).page;
  const ana = await person("ana@tail.net", "Ana");
  const leo = (await person("leo@tail.net", "Leo")).page;

  // Error screens: an address the app doesn't have, a room that's gone, and
  // someone who isn't signed in through Tailscale.
  const res = await jose.goto(base + "/no-such-page");
  if (res?.status() !== 404) throw new Error(`unknown address answered ${String(res?.status())}, not 404`);
  await expect(jose.getByRole("heading", { name: "We couldn't find that page", level: 1 })).toBeVisible();
  await audit(jose, "not found page");
  await jose.goto(base + "/room/zzzzzz");
  await expect(jose.getByRole("heading", { name: "This room is gone", level: 1 })).toBeVisible();
  await audit(jose, "room gone");
  const stranger = await (await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" })).newPage();
  await stranger.goto(base + "/");
  await expect(stranger.getByRole("heading", { name: "Sign in with Tailscale", level: 2 })).toBeVisible();
  await audit(stranger, "dashboard, not signed in");
  await stranger.goto(base + "/room/zzzzzz");
  await expect(stranger.getByRole("heading", { name: "Sign in with Tailscale", level: 1 })).toBeVisible();
  await audit(stranger, "room, not signed in");
  const api = await fetch(base + "/api/no-such-thing");
  if (api.status !== 404 || !(api.headers.get("content-type") ?? "").includes("json")) throw new Error("unknown API address should be a JSON 404");
  ok("error pages: not found (404), room gone, Tailscale sign-in, unknown API address");

  await jose.goto(base + "/");
  await raissa.goto(base + "/");
  await expect(jose.getByText("Signed in as José")).toBeVisible();
  ok("signed in by (simulated) Tailscale identity, accents intact");
  await audit(jose, "dashboard");

  await jose.getByLabel("Room name").fill("Friday karaoke");
  await jose.getByRole("button", { name: "Create room" }).click();
  await expect(jose.getByRole("heading", { name: "Friday karaoke", level: 1 })).toBeVisible();
  const roomUrl = jose.url();
  await expect(raissa.getByRole("heading", { name: "Friday karaoke" })).toBeVisible();
  ok("new room appears live on other dashboards");

  await raissa.getByRole("link", { name: "Join Friday karaoke" }).click();
  await raissa.getByRole("button", { name: "Join this room" }).click();
  await ana.page.goto(roomUrl);
  await ana.page.getByRole("button", { name: "Join this room" }).click();
  await expect(jose.getByRole("heading", { name: "Players (3)" })).toBeVisible();
  ok("players join from the dashboard or the invite link");
  await audit(jose, "lobby, host");
  await audit(raissa, "lobby, guest");

  if ((await raissa.getByLabel("Time per card").count()) !== 0) throw new Error("guests must not edit rules");
  await jose.getByLabel("Time per card").selectOption("30");
  await expect(raissa.getByText("30 seconds")).toBeVisible();
  ok("only the host sets the rules; guests see changes live");

  await raissa.getByLabel("Words on your turns").selectOption({ label: "Português only" });
  await expect(jose.getByText("words: Português only")).toBeVisible();
  ok("a player picks their own languages; everyone sees it");

  await jose.getByRole("button", { name: "Start the game" }).click();
  await expect(raissa.getByText("Game on, room locked")).toBeVisible();
  await leo.goto(roomUrl);
  await expect(leo.getByText("you're watching")).toBeVisible();
  if ((await leo.getByRole("button", { name: "Join this room" }).count()) !== 0) throw new Error("late arrival could join");
  ok("room locks at start: a late arrival can watch, not join");

  for (const [singer, other, who, lang] of [
    [jose, raissa, "José", "English"],
    [raissa, jose, "Raissa", "Português"],
  ]) {
    await expect(singer.getByRole("button", { name: "Done, judge me" })).toBeVisible({ timeout: 15000 });
    const shown = await other.locator("[class*=_lang_]").first().innerText();
    if (!shown.includes(lang)) throw new Error(`${who}'s card is in ${shown}, expected ${lang}`);
    await audit(singer, `singing (${who})`);
    await singer.waitForTimeout(1200);
    await singer.getByRole("button", { name: "Done, judge me" }).click();
    await expect(other.getByRole("region", { name: "The judge's verdict" })).toBeVisible({ timeout: 10000 });
  }
  ok("turns pass in order, each in the singer's own languages; everyone gets the judge's verdict");
  await audit(jose, "verdict");

  await ana.ctx.close();
  await expect(jose.getByText("Offline")).toBeVisible();
  await expect(jose.getByText("Ana dropped off, so this turn is a miss.")).toBeVisible({ timeout: 50000 });
  ok("a player who drops off stays in and gets a miss");
  await expect(jose.getByRole("button", { name: "Done, judge me" })).toBeVisible({ timeout: 15000 });
  ok("the game moves on to the next player");
} catch (e) {
  failures++;
  console.log("✗ " + (e instanceof Error ? e.message.split("\n").slice(0, 8).join("\n") : String(e)));
} finally {
  await browser.close();
  stopServer();
  fakeOpenAI.close();
}
console.log(failures ? `\n${String(failures)} problem(s)` : "\nMultiplayer test passed.");
process.exit(failures ? 1 : 0);
