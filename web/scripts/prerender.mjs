// After `vite build` and the SSR build of src/entry-server.tsx: renders the app to
// HTML and writes it into dist/index.html, so the page arrives with real content.
import { readFileSync, rmSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const ssr = new URL("../dist-ssr/", import.meta.url);

const { render } = await import(new URL("entry-server.js", ssr).href);
let app = await render();

// React emits document metadata (<title>, <meta>, <link>) first; it belongs in <head>.
const hoisted = [];
app = app.replace(/^(?:<(?:title|meta|link)\b[^>]*>(?:[^<]*<\/title>)?)+/, (tags) => {
  hoisted.push(tags);
  return "";
});

const indexPath = new URL("index.html", dist);
let html = readFileSync(indexPath, "utf8");
if (!html.includes('<div id="root"></div>')) throw new Error("index.html has no empty #root to fill");
html = html.replace('<div id="root"></div>', `<div id="root">${app}</div>`);
if (hoisted.length) html = html.replace(/<title>[^<]*<\/title>/, hoisted.join(""));
writeFileSync(indexPath, html);
rmSync(ssr, { recursive: true, force: true });
console.log(`Prerendered ${String(app.length)} characters of HTML into dist/index.html`);
