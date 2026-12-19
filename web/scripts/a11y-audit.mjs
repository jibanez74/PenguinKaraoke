// Accessibility audit: plays through every game state in Chrome and runs axe-core
// (the engine behind Chrome Lighthouse's accessibility audit) against WCAG 2.2 A/AA
// plus axe best practices, in light and dark mode, on a phone-sized and a desktop screen.
//
// Usage:  npm run build && npm run a11y
// Chrome: uses Playwright's Chromium, or set CHROME_PATH to an installed Chrome.
// The API is faked in the browser, so no Go server or OpenAI key is needed.

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const DIST = new URL("../dist/", import.meta.url).pathname;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

// Static server for the built app.
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  if (path === "/" || !extname(path)) path = "/index.html";
  try {
    const body = readFileSync(join(DIST, path));
    res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const verdict = {
  heard: "Love is in the air, everywhere I look around",
  sang: true,
  word_found: true,
  real_song: true,
  song: "Love Is in the Air",
  artist: "John Paul Young",
  pass: true,
  say: "Three points! Love Is in the Air, and so is your vibrato.",
};

async function mockApi(page, { judge = true, judgeDelay = 1500 } = {}) {
  await page.route("**/api/health", (r) => r.fulfill({ json: { judge, tts: false, model: "mock" } }));
  await page.route("**/api/judge", async (r) => {
    await new Promise((ok) => setTimeout(ok, judgeDelay));
    await r.fulfill({ json: verdict });
  });
  await page.route("**/api/speak", (r) => r.fulfill({ status: 502, json: { error: "off in tests" } }));
  await page.route("**/api/rate", async (r) => {
    await new Promise((ok) => setTimeout(ok, 600));
    const { words } = r.request().postDataJSON();
    await r.fulfill({ json: { ratings: words.map((w, i) => ({ word: w, points: (i % 3) + 1 })) } });
  });
  // Fonts come from Google; skip them so the audit runs offline.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
}

const results = [];
async function audit(page, label) {
  await page.waitForTimeout(150);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  const { violations, passes } = await page.evaluate(
    (tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }),
    TAGS,
  );
  results.push({ label, violations, passes: passes.length });
  const mark = violations.length ? "✗" : "✓";
  console.log(`${mark} ${label}${violations.length ? `: ${violations.length} problem(s)` : ""}`);
  for (const v of violations) {
    console.log(`    [${v.impact}] ${v.id}: ${v.help}`);
    for (const n of v.nodes.slice(0, 3)) console.log(`        ${n.target.join(" ")}  ${n.failureSummary?.split("\n")[1]?.trim() ?? ""}`);
  }
}

const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el && el !== document.body ? `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}"` : "(nothing)";
  });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

for (const [scheme, viewport] of [
  ["light", { width: 390, height: 844 }],
  ["dark", { width: 1280, height: 900 }],
]) {
  console.log(`\n${scheme} mode, ${viewport.width}px wide`);
  const ctx = await browser.newContext({ colorScheme: scheme, viewport, permissions: ["microphone"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    page error:", e.message));
  await mockApi(page);
  await page.goto(base + "local"); // the one-device game; rooms are covered by the multiplayer test
  await page.getByRole("button", { name: "Draw a card" }).waitFor();
  await audit(page, "Start screen");

  // Your own words, rated by the (mock) judge.
  await page.getByLabel("Your own words").fill("parachute, mofongo, sol");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await audit(page, "Adding your own words (judge rating them)");
  await page.getByRole("button", { name: "Remove sol" }).waitFor();
  await audit(page, "Game setup with your own words");

  // Keyboard only from here: Space draws, focus should follow the turn.
  await page.getByRole("button", { name: "Draw a card" }).focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(120);
  await audit(page, "Picking a card");
  await page.getByRole("button", { name: "Done, judge me" }).waitFor();
  console.log("    focus after the card lands:", await focused(page));
  await audit(page, "Singing (recording)");

  await page.getByRole("button", { name: "Pause" }).click();
  await audit(page, "Paused");
  await page.getByRole("button", { name: "Resume" }).click();

  await page.getByRole("button", { name: "Done, judge me" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Skip the judge/ }).waitFor();
  console.log("    focus while judging:", await focused(page));
  await audit(page, "Judge deciding");

  await page.getByRole("button", { name: "Next turn" }).waitFor({ timeout: 10000 });
  console.log("    focus on the verdict:", await focused(page));
  await audit(page, "Verdict");
  await page.getByRole("button", { name: /Overrule/ }).click();
  await audit(page, "Verdict, overruled");
  await page.getByRole("button", { name: "Next turn" }).click();
  console.log("    focus on the next turn:", await focused(page));

  // Players judge: turn the AI judge off and play to a win.
  await page.getByLabel("Judge listens and rules").uncheck();
  await page.getByLabel("Play to").selectOption("10");
  for (let i = 0; i < 12 && !(await page.getByRole("button", { name: "Play again" }).isVisible()); i++) {
    await page.getByRole("button", { name: "Draw a card" }).click();
    const sang = page.getByRole("button", { name: /^Sang it/ });
    await sang.waitFor();
    if (i === 0) await audit(page, "Players judging");
    await sang.click();
    await page.waitForTimeout(150);
  }
  console.log("    focus on the win:", await focused(page));
  await audit(page, "Game won");
  await ctx.close();
}

// Keyboard order on a fresh page.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await mockApi(page);
  await page.goto(base + "local"); // the one-device game; rooms are covered by the multiplayer test
  await page.getByRole("button", { name: "Draw a card" }).waitFor();
  const order = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    order.push(await focused(page));
  }
  console.log("\nTab order:", order.join(" → "));
  await ctx.close();
}

await browser.close();
server.close();
const bad = results.filter((r) => r.violations.length);
console.log(`\n${results.length - bad.length}/${results.length} screens with no accessibility violations.`);
process.exit(bad.length ? 1 : 0);
