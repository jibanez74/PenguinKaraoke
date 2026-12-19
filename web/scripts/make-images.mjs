// Draws the favicon PNGs, app icons and the social preview card into public/,
// using the game's own fonts and colours. Run after changing the design:
//   CHROME_PATH=/path/to/chrome node scripts/make-images.mjs
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = new URL("../", import.meta.url);
const out = (name) => new URL(`public/${name}`, root).pathname;
const font = (p) => pathToFileURL(new URL(`node_modules/${p}`, root).pathname).href;
// The logo (src/assets/logo.svg) is the source for every icon.
const logo = readFileSync(new URL("src/assets/logo.svg", root), "utf8");
const logoInner = logo.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<!--[\s\S]*?-->/g, "").trim();
const badge = (rx, scale) => {
  const shift = (128 - 128 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="${String(rx)}" fill="#1f3fd1"/><g transform="translate(${shift.toFixed(1)} ${(shift + 1).toFixed(1)}) scale(${String(scale)})">${logoInner}</g></svg>`;
};
// Rounded badge for tabs and home screens; full-bleed with a safe margin for maskable icons.
const icon = badge(28, 0.9);
const maskable = badge(0, 0.72);
writeFileSync(out("favicon.svg"), icon + "\n");

const fonts = `
@font-face { font-family: "Shrikhand"; src: url("${font("@fontsource/shrikhand/files/shrikhand-latin-400-normal.woff2")}") format("woff2"); }
@font-face { font-family: "Atkinson"; font-weight: 200 800; src: url("${font("@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2")}") format("woff2"); }`;

const notes = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96' viewBox='0 0 72 72'%3E%3Cg fill='%23ffffff' fill-opacity='.08'%3E%3Cpath d='M14 8v22.5a6 6 0 1 0 3 5.2V15l14-3v14.5a6 6 0 1 0 3 5.2V4z'/%3E%3Cpath d='M52 40v18.5a6 6 0 1 0 3 5.2V46h8v-6z'/%3E%3C/g%3E%3C/svg%3E")`;

const card = `<!doctype html><meta charset="utf-8"><style>${fonts}
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; overflow: hidden; background: #1f3fd1 ${notes}; color: #fff; font-family: "Atkinson"; display: grid; grid-template-columns: 600px 1fr; align-items: center; padding: 0 70px; }
h1 { font: 400 104px/0.95 "Shrikhand"; color: #ffd23f; }
.logo { width: 120px; height: 120px; margin-bottom: 14px; } .logo svg { width: 100%; height: 100%; }
p { font-size: 32px; line-height: 1.3; margin-top: 20px; max-width: 520px; }
ul { list-style: none; padding: 0; display: flex; gap: 12px; margin-top: 26px; font-size: 24px; font-weight: 700; }
li { padding: 6px 18px; border-radius: 999px; background: rgba(255,255,255,.16); }
.card { justify-self: center; width: 440px; height: 290px; border-radius: 34px; background: #ffd23f; color: #17171a; rotate: -6deg; box-shadow: 0 22px 0 rgba(0,0,0,.25); position: relative; display: grid; place-items: center; }
.word { font: 400 62px "Shrikhand"; margin-top: 46px; }
.pts { position: absolute; top: 22px; left: 22px; background: #d6195f; color: #fff; border-radius: 18px; padding: 10px 14px 8px; display: grid; justify-items: center; line-height: 1; box-shadow: 0 0 0 4px #fff; }
.pts b { font: 400 40px "Shrikhand"; } .pts span { font-size: 15px; font-weight: 700; margin-top: 4px; }
.time { position: absolute; top: 24px; right: 30px; font: 400 54px "Shrikhand"; }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 18px; border-radius: 0 0 34px 34px; background: linear-gradient(90deg, #17171a 70%, rgba(0,0,0,.12) 70%); }
</style>
<div><div class="logo">${logo}</div><h1>Sing the word</h1><p>Draw a card. Sing a song with that word before the buzzer.</p><ul><li>AI judge</li><li>English</li><li>Español</li><li>Português</li></ul></div>
<div class="card"><div class="pts"><b>3</b><span>points</span></div><div class="time">42</div><div class="word" lang="es">corazón</div><div class="bar"></div></div>`;

const iconPage = (size, full) => `<!doctype html><style>* { margin: 0; } body { width: ${String(size)}px; height: ${String(size)}px; }
svg { display: block; width: 100%; height: 100%; }</style>${full ? maskable : icon}`;

const dir = mkdtempSync(join(tmpdir(), "singword-img-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

async function shot(html, width, height, file, transparent = false) {
  const page = await browser.newPage({ viewport: { width, height } });
  const path = join(dir, `${file}.html`);
  writeFileSync(path, html);
  await page.goto(pathToFileURL(path).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out(file), omitBackground: transparent });
  await page.close();
  console.log("wrote public/" + file);
}

await shot(card, 1200, 630, "og-image.png");
await shot(iconPage(32, false), 32, 32, "favicon-32.png", true);
await shot(iconPage(180, true), 180, 180, "apple-touch-icon.png");
await shot(iconPage(192, false), 192, 192, "icon-192.png", true);
await shot(iconPage(512, false), 512, 512, "icon-512.png", true);
await shot(iconPage(512, true), 512, 512, "icon-maskable-512.png");
await browser.close();
