import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 31.2 regression test — MT-91 today-workouts disclosure.
 *
 * Below 1101 px the today column collapses into a `<details>` disclosure
 * so the calendar rides above the fold. Above 1101 px the disclosure is
 * open by default so desktop users see every active program immediately.
 *
 * The open state is driven imperatively from a `matchMedia` listener
 * (not a controlled `open` prop) so user toggles between breakpoint
 * events are preserved. This spec asserts both the narrow (collapsed)
 * and desktop (open) mount-time defaults and a click round-trip at the
 * narrow breakpoint — all in a single test block so we only authenticate
 * once and stay under the progressive-auth throttle that guards the
 * login endpoint.
 */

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

test("schedule today disclosure — narrow collapses, desktop opens (MT-91)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Narrow (below the 1101 breakpoint) → collapsed on mount.
  await page.setViewportSize({ width: 1099, height: 900 });
  await page.goto("/schedule");
  const disclosure = page.locator(".schedule-today-dropdown");
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute("open", "");

  // Clicking the summary expands it + renders the workout cards.
  await page.locator(".schedule-today-summary").click();
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(page.locator(".today-workout-card").first()).toBeVisible();

  // Desktop (≥1101) → open on mount, cards visible without interaction.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/schedule");
  await expect(disclosure).toBeVisible();
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(page.locator(".today-workout-card").first()).toBeVisible();
});
