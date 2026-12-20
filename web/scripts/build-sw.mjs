// Builds dist/sw.js with the list of files to keep offline and a version hash of the build.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const web = new URL("../", import.meta.url).pathname;
const dist = join(web, "dist");

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [relative(dist, p).split(sep).join("/")];
  });

// The worker caches "/" as the server fills it in, not the raw index.html.
const skip = new Set(["index.html", "sw.js", "og-image.png", ".keep"]);
const files = walk(dist)
  .filter((f) => !skip.has(f) && !f.endsWith(".map"))
  .sort();

const hash = createHash("sha256");
for (const f of [...files, "index.html"]) hash.update(f).update(readFileSync(join(dist, f)));
const version = hash.digest("hex").slice(0, 12);
const bytes = files.reduce((n, f) => n + statSync(join(dist, f)).size, 0);

await build({
  entryPoints: [join(web, "sw/sw.ts")],
  outfile: join(dist, "sw.js"),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  legalComments: "none",
  define: { __PRECACHE__: JSON.stringify(files.map((f) => `/${f}`)), __VERSION__: JSON.stringify(version) },
  logLevel: "warning",
});
// Vite empties dist/ on each build; Go's embed needs the placeholder (web/dist.go).
writeFileSync(join(dist, ".keep"), "");

console.log(`Service worker: version ${version}, ${files.length} files saved for offline (${Math.round(bytes / 1024)} kB)`);
