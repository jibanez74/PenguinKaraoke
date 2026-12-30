import { defineConfig, devices } from "@playwright/test";
import { INSTALLABLE, ROOMS } from "./ports.ts";

const phone = { viewport: { width: 390, height: 844 } };

export default defineConfig({
  testDir: ".",
  outputDir: "../.e2e/results",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    ...devices["Desktop Chrome"],
    ...phone,
    trace: "retain-on-failure",
    permissions: ["microphone"],
    launchOptions: {
      executablePath: process.env.CHROME_PATH ?? undefined,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    },
  },
  projects: [
    { name: "one-device", testMatch: "one-device.spec.ts", use: { baseURL: ROOMS } },
    // Injected sign-in headers crash headless Chrome's tab when a service worker is
    // running, so rooms run without one; the installable project tests the worker.
    { name: "rooms", testMatch: /(rooms|pages|recovery)\.spec\.ts/, use: { baseURL: ROOMS, serviceWorkers: "block" } },
    { name: "installable", testMatch: "installable.spec.ts", use: { baseURL: INSTALLABLE } },
  ],
  webServer: {
    command: "node e2e/servers.ts",
    cwd: "..",
    url: `${INSTALLABLE}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "ignore",
  },
});
