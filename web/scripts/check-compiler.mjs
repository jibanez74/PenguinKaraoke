// Fails if the React Compiler skips any function in src/. The compiler skips
// silently at build time (the code still works, just unoptimised), so this makes
// a skipped component a CI error instead of a surprise.
//
// Usage: npm run compiler:check
import { transformSync } from "@babel/core";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = new URL("../src/", import.meta.url).pathname;
const files = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts"));

let compiled = 0;
const problems = [];
for (const file of files) {
  const path = join(SRC, file);
  transformSync(readFileSync(path, "utf8"), {
    filename: path,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["jsx", "typescript"] },
    plugins: [
      [
        "babel-plugin-react-compiler",
        {
          logger: {
            logEvent(_filename, event) {
              if (event.kind === "CompileSuccess") compiled++;
              else if (event.kind === "CompileError" || event.kind === "CompileDiagnostic" || event.kind === "PipelineError") {
                const d = event.detail ?? {};
                const reason = d.options?.reason ?? d.reason ?? String(d);
                const line = d.options?.details?.[0]?.loc?.start?.line ?? d.loc?.start?.line ?? "?";
                problems.push(`${file}:${String(line)}  ${event.fnName ?? ""}  ${reason}`);
              }
            },
          },
        },
      ],
    ],
  });
}

for (const p of problems) console.log("✗", p);
console.log(`${String(compiled)} components and hooks compiled by the React Compiler, ${String(problems.length)} skipped.`);
process.exit(problems.length ? 1 : 0);
