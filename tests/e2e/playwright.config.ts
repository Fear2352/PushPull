import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright configuration for the Push-Pull E2E suite.
 *
 * Invocation: `make qa-e2e` (or `HEADLESS=1 make qa-e2e` for CI-mode).
 * Prerequisite: the dev stack must be running (`make dev-up`) and the
 * large-corpus seeder must have populated the QA user + data
 * (`make seed-large-corpus`).
 *
 * Dev-stack DNS: the stack is served at `push-pull.dev` /
 * `api.push-pull.dev` but these are NOT in /etc/hosts by default. The
 * `--host-resolver-rules` Chrome flag pins the three dev domains to
 * 127.0.0.1 at the browser level so tests run without requiring a
 * hosts-file mutation on every dev machine.
 *
 * Self-signed TLS: `ignoreHTTPSErrors` is on because dev uses a
 * self-signed cert. `--ignore-certificate-errors-spki-list` is not set
 * — Chromium's `--host-resolver-rules` + Playwright's
 * `ignoreHTTPSErrors` covers the dev case without silencing real TLS
 * problems that a CI cert should surface.
 */
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "https://push-pull.dev";
const HEADLESS = !!process.env.HEADLESS;

export default defineConfig({
  testDir: "./",
  testMatch: ["*.spec.ts"],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  retries: 1,
  workers: 1,
  fullyParallel: false,
  reporter: [
    ["list"],
    ["html", { outputFolder: "../../reports/playwright", open: "never" }],
  ],
  outputDir: "./test-results",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
    ignoreHTTPSErrors: true,
    headless: HEADLESS,
    launchOptions: {
      args: [
        // Pin dev domains to localhost without needing /etc/hosts edits.
        "--host-resolver-rules=MAP push-pull.dev 127.0.0.1, MAP api.push-pull.dev 127.0.0.1, MAP www.push-pull.dev 127.0.0.1",
      ],
    },
  },
  projects: [
    {
      name: "chromium-desktop",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
