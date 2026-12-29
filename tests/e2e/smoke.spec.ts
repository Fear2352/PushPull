import { test, expect, type ConsoleMessage, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Smoke E2E suite — Phase 8 task 8.1 of the testing-infra plan.
 *
 * One-login, many-navigations floor for every authed top-level page.
 * Each page must (1) resolve to a non-5xx HTTP status, (2) paint its
 * `<h1>` landmark, (3) emit zero `console.error`, and (4) serve zero
 * 5xx responses during load. This is the first Playwright spec that
 * drives the real Next.js 16 bundle past initial paint — Phase 5's
 * auth spec intentionally went around rendering via `page.evaluate
 * (fetch())` because the dev bundle didn't hydrate in Chromium. The
 * fix landed in commit `c94df89` (Phase 5 follow-up: `push-pull.dev`
 * / `www` / `api` added to `allowedDevOrigins` in `next.config.ts`).
 * If any navigation below fails to render its landmark, the
 * hydration fix has regressed — surface it as a blocker, not a skip.
 *
 * **Strict-where-it-matters console policy.** The plan's goal (edge
 * case §8.1) is to fail the suite on pagination / envelope drift —
 * the exact class of regression the Phase 7 safety net missed. After
 * Reaudit Testing Infra Phase 8 (2026-04-18, RT-11) the dev nginx
 * `limit_req zone=api` has `burst=200` (env-driven; prod stays 30),
 * which absorbs the parallel lookup / stats fan-out during a back-
 * to-back walk across 14 pages, so the regex ignores that used to
 * paper over dev-burst 503s are gone. The only surviving ignore is:
 *
 *   1. Next.js 16 dev HMR WebSocket does not route through nginx.
 *      Logs a harmless `WebSocket connection … failed` on every
 *      client-rendered page — dev-only, not a regression.
 *
 * Deliberately NOT ignored: `ApiShapeError`, `TypeError`, "Expected
 * ... got ..." zod messages, CORS / net::ERR_FAILED of any flavour,
 * 4xx/5xx resource-load failures from any API path, uncaught
 * `pageerror` exceptions. Any of those surfacing fails the suite — a
 * CORS console message now signals a real misconfiguration, not a
 * masked burst overflow.
 *
 * Additionally, an explicit `ApiShapeError` substring probe runs
 * across every console message (any type, not just error) as belt-
 * and-braces insurance against the primary failure class.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (for the QA
 * user + populated lists).
 *
 * Runtime target: < 30 s headless.
 */

const CONSOLE_IGNORES: readonly RegExp[] = [
  // Dev-only Next.js HMR WebSocket (not proxied by nginx).
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const SERVER_IGNORES: readonly RegExp[] = [
  // Next.js dev chunk compilation occasionally 503s via nginx. This is
  // Next-dev-server noise, not API behaviour — the /_next/ path never
  // exercises the api-zone rate limiter.
  /\/_next\//,
];

const AUTHED_PAGES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: "/dashboard", heading: "Dashboard" },
  { path: "/schedule", heading: "Schedule" },
  { path: "/active-programs", heading: "Active Programs" },
  { path: "/log", heading: "Log" },
  { path: "/stats", heading: "Stats" },
  { path: "/library", heading: "Library" },
  { path: "/discover", heading: "Discover" },
  { path: "/workspace", heading: "Workspace" },
  { path: "/feed", heading: "Feed" },
  { path: "/starred", heading: "Starred" },
];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  // Clear the Laravel rate-limit + session cache so repeat local runs
  // start from a clean slate. The auth throttle is IP-keyed; a prior
  // session's login failures bleed into this one without the reset.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[smoke.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.afterAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

test("authed pages all render, emit no console errors, and serve no 5xx", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Belt-and-braces ApiShapeError probe. The Phase 7 safety net (fixture
  // canaries + backend envelope pins) should catch shape drift before
  // the frontend runs, and the strict console watcher below should catch
  // it during render — but "ApiShapeError" is the specific string the
  // runtime guard in `lib/api/parseResponse.ts` throws when a zod parse
  // fails, and it pays to name the failure class explicitly so a smoke
  // regression is unambiguous in the test output.
  const shapeErrorMessages: string[] = [];
  const shapeErrorListener = (msg: ConsoleMessage) => {
    if (msg.text().includes("ApiShapeError")) {
      shapeErrorMessages.push(`[${msg.type()}] ${msg.text()}`);
    }
  };
  page.on("console", shapeErrorListener);

  for (const { path, heading } of AUTHED_PAGES) {
    await gotoAndAssert(page, path, heading);
  }

  page.off("console", shapeErrorListener);
  expect(
    shapeErrorMessages,
    `ApiShapeError leaked into console during smoke:\n${shapeErrorMessages.join("\n")}`,
  ).toEqual([]);

  await apiLogout(page);
});

/**
 * Navigate to `path`, wait for its `<h1>` landmark, and assert the
 * navigation produced zero console errors and zero 5xx responses.
 *
 * The console + server watchers attach fresh for each page so a
 * failure points at the specific route that broke — not at the tail of
 * a buffer spanning all 14.
 */
async function gotoAndAssert(
  page: Page,
  path: string,
  heading: string,
): Promise<void> {
  const stopConsoleWatch = watchConsoleErrors(page, [...CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...SERVER_IGNORES]);

  const resp = await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(
    resp?.status() ?? 0,
    `HTTP status navigating to ${path}`,
  ).toBeLessThan(500);

  await expect(
    page.getByRole("heading", { level: 1, name: heading }).first(),
    `h1 "${heading}" for ${path}`,
  ).toBeVisible({ timeout: 10_000 });

  // Wait for the page to fully settle before moving on. Two reasons:
  //   1. Lets React Query's post-paint fetches complete against this
  //      page instead of the next one, so any 5xx / console.error from
  //      *this* page's work is attributed here (not swallowed because
  //      we've already moved on).
  //   2. Gives the nginx api-zone rate-limit bucket (`limit_req … api`
  //      at 10r/s, dev burst=200 / prod burst=30 — see nginx template +
  //      Phase 8 audit) time to drain. A back-to-back walk across 14
  //      authed pages fires ~50+ XHRs in a few seconds, which is enough
  //      to exhaust the burst and start 503-ing `/auth/user` — in which
  //      case `RequireAuth` observes a null user and redirects to
  //      `/login`, producing a "heading not found" failure that looks
  //      like a regression but is dev-stack pacing. Networkidle + a
  //      short settle gap is a pragmatic pace.
  //      Cross-reference: visual-qa.spec § ignore rationale, Phase 6
  //      audit entry.
  await page.waitForLoadState("networkidle", { timeout: 2_000 }).catch(() => {
    // networkidle may never land if a long-polling connection (HMR,
    // service worker) is active — swallow the timeout and move on.
  });

  stopServerWatch();
  stopConsoleWatch();
}
