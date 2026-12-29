import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 28.Z regression test — MT-120 cross-page no-h-scroll.
 *
 * Sweeps every authenticated `(app)` route from MT-120's evidence table
 * at the two breakpoints that surfaced overflow (375 phone, 950 tablet)
 * and asserts `document.documentElement.scrollWidth <= innerWidth + 2`
 * (2 px subpixel-rendering tolerance).
 *
 * Phase 28.1 fixed the dominant root cause (`.info-popover-card`'s
 * phantom layout footprint via `display: none` on the hidden state).
 * One known remaining case is flagged in KNOWN_FAILING until the
 * downstream phase lands:
 *   - users/:username 375 tab row → MT-133 / Phase 39 (asset-type nav + scroll-tabs fade)
 *
 * Phase 37 closed the library 375 chip-row case by mounting the
 * library hub on `<UnifiedFilterBar collapsible>` — the chip row now
 * lives inside a `<details>` collapsed below 1200 px, so it never
 * lays out at 375 and the page fits the viewport.
 *
 * Phase 38 closed the starred 375 chip-row case via the same
 * mechanism (collapsible disclosure on `<UnifiedFilterBar>`).
 *
 * Phase 39 closed the user-profile 375 tab-row case by swapping
 * `<UnifiedFilterBar scope={...}>` for the shared `<AssetTypeNav>` —
 * equal-width (flex: 1 1 0) tabs can't overflow the viewport.
 *
 * /schedule@375 was on the original Phase 28 known-failing list but
 * passes now — Phase 23's shell-margin work removed the overflow.
 * Verified during 28.Z; left as expected-pass.
 */

const ROUTES = [
  "/dashboard",
  "/schedule",
  "/log",
  "/stats",
  "/feed",
  "/discover",
  "/workspace",
  "/library",
  "/starred",
  "/users/qa-user",
  "/active-programs",
  "/settings",
  "/users/qa-user/workouts/seeder-workout-047",
] as const;

const VIEWPORTS = [
  { width: 375, height: 812, label: "375" },
  { width: 950, height: 800, label: "950" },
] as const;

// Routes that still overflow at 375 due to bugs scheduled for later
// phases. Flip these to passing as each phase lands.
const KNOWN_FAILING: Record<string, string> = {};

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // best-effort
  }
});

test("no horizontal scroll across (app) routes at 375 + 950 (MT-120)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  const failures: string[] = [];

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    for (const route of ROUTES) {
      const key = `${route}@${viewport.label}`;
      await page.goto(route);
      // Allow any hydration / async data the page does on mount to land
      // before measuring layout.
      await page.waitForLoadState("networkidle").catch(() => {});
      const measurement = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }));
      const overflow = measurement.sw - measurement.iw;
      const expected = !KNOWN_FAILING[key];
      const passes = overflow <= 2;
      if (expected && !passes) {
        failures.push(`${key}: scrollWidth=${measurement.sw} iw=${measurement.iw} (overflow ${overflow} px)`);
      }
      if (!expected && passes) {
        // A "known failing" route is now passing — flag so we tighten
        // the test as soon as the downstream phase lands.
        failures.push(
          `${key}: now passes — remove from KNOWN_FAILING (was: ${KNOWN_FAILING[key]})`,
        );
      }
    }
  }

  expect(failures, failures.join("\n")).toEqual([]);
});
