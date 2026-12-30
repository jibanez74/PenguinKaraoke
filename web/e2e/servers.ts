// Started by Playwright (see playwright.config.ts). Builds once, then runs the fake
// OpenAI API and two game servers until Playwright stops it.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { FAKE_OPENAI, INSTALLABLE, INSTALLABLE_DIST, ROOMS } from "./ports.ts";

const root = new URL("../../", import.meta.url).pathname;
const bin = new URL("../.e2e/", import.meta.url).pathname;
const go = (...args: string[]) => execFileSync("go", args, { cwd: root, stdio: "inherit" });

go("build", "-o", bin + "server", "./cmd/server");
go("build", "-o", bin + "fakeopenai", "./internal/openaitest/fakeopenai");
// The installable-app test rewrites sw.js to publish an "update", so it gets its own copy.
rmSync(INSTALLABLE_DIST, { recursive: true, force: true });
cpSync(new URL("../dist/", import.meta.url).pathname, INSTALLABLE_DIST, { recursive: true });

// A new database for every run. Its folder is made by the server.
const data = bin + "data/";
rmSync(data, { recursive: true, force: true });

const children: ChildProcess[] = [];
const run = (name: string, args: string[], env: Record<string, string> = {}) => {
  children.push(spawn(bin + name, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } }));
};
const addr = (url: string) => url.replace("http://", "");

run("fakeopenai", ["-addr", FAKE_OPENAI]);
run("server", [], { ADDR: addr(ROOMS), DEV_USER_HEADER: "on", OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://${FAKE_OPENAI}`, DB_PATH: data + "rooms.db" });
run("server", [], { ADDR: addr(INSTALLABLE), DEV_USER: "jose@tail.net|José", STATIC_DIR: INSTALLABLE_DIST, DB_PATH: data + "installable.db" });

const stop = () => {
  children.forEach((c) => c.kill());
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
