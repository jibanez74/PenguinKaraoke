import { type ChildProcess, spawn } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import type { Browser, Page } from "@playwright/test";
import { audit, expect, player, test } from "./fixtures.ts";
import { FAKE_OPENAI, RESTARTED, RESTARTED_PROXY } from "./ports.ts";

const root = new URL("../../", import.meta.url).pathname;
const bin = new URL("../.e2e/", import.meta.url).pathname;

/** A game server of its own, behind a proxy that answers 502 while it's down, as Tailscale Serve does. */
async function startServer() {
  let server: ChildProcess | undefined;
  const start = async () => {
    server = spawn(bin + "server", [], {
      cwd: root,
      stdio: "ignore",
      env: { ...process.env, ADDR: RESTARTED.replace("http://", ""), DEV_USER_HEADER: "on", OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://${FAKE_OPENAI}`, DB_PATH: bin + "data/restarted.db" },
    });
    await expect.poll(() => fetch(`${RESTARTED}/api/health`).then((r) => r.ok, () => false)).toBe(true);
  };
  const stop = async () => {
    if (!server) return;
    const down = new Promise((ok) => server?.once("exit", ok));
    server.kill();
    await down;
    server = undefined;
  };
  const proxy = createServer((req, res) => {
    const upstream = httpRequest(RESTARTED + (req.url ?? "/"), { method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((ok) => proxy.listen(Number(new URL(RESTARTED_PROXY).port), "127.0.0.1", ok));
  await start();
  return {
    start,
    stop,
    close: async () => {
      await stop();
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}

/** A game between José, who hosts and sings first, and Raissa. `prepare` runs before José opens the page. */
async function startGame(browser: Browser, origin = "", prepare?: (jose: Page) => Promise<void>) {
  const jose = (await player(browser, "jose@tail.net", "José")).page;
  const raissa = (await player(browser, "raissa@tail.net", "Raissa")).page;
  await prepare?.(jose);
  await jose.goto(`${origin}/rooms`);
  await jose.getByRole("button", { name: "Create room" }).click();
  await jose.waitForURL(/\/room\//);
  await raissa.goto(jose.url());
  await raissa.getByRole("button", { name: "Join this room" }).click();
  await jose.getByRole("button", { name: "Start the game" }).click();
  return { jose, raissa };
}

test("a server restart: players see it, then that the room is gone, and the Rooms page comes back", async ({ browser }) => {
  const server = await startServer();
  try {
    const { jose, raissa } = await startGame(browser, RESTARTED_PROXY);
    await raissa.goto(`${RESTARTED_PROXY}/rooms`);
    await expect(raissa.getByRole("link", { name: /^Watch José's room/ })).toBeVisible();
    await server.stop();
    for (const [page, text] of [[jose, "Connection lost. Reconnecting…"], [raissa, "Reconnecting…"]] as const) {
      await expect(page.getByRole("status").filter({ hasText: "Connection lost" })).toBeAttached(); // read out, once
      await expect(page.getByRole("main").getByText(text)).toBeVisible();
    }
    await server.start();
    await expect(jose.getByRole("heading", { name: "This room is gone" })).toBeFocused({ timeout: 20_000 });
    await expect(raissa.getByText("No rooms yet.")).toBeVisible({ timeout: 20_000 });
  } finally {
    await server.close();
  }
});

test("a singer whose mic is blocked can still sing: the host decides", async ({ browser }) => {
  const { jose, raissa } = await startGame(browser, "", async (page) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
    });
  });
  await expect(jose.getByRole("alert")).toContainText("the host decides");
  await jose.getByRole("button", { name: /^Done/ }).click();
  await expect(jose.getByRole("button", { name: /^Sang it/ })).toBeVisible();
  await expect(raissa.getByText("There's no recording for the judge.")).toBeVisible();
  await audit(jose, "host decides without a recording");
  await jose.getByRole("button", { name: /^Sang it/ }).click();
  await expect(raissa.getByRole("main").getByText(/^\d points? for José!$/)).toBeVisible();
});
