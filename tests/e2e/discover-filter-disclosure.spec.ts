import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 35.2 regression test — MT-102 discover filter disclosure.
 *
 * Below 1200 px the discover filter panel collapses into a `<details>`
 * disclosure so the results grid rides above the fold. Above 1200 px the
 * disclosure is open by default so desktop users see every filter
 * immediately. The open state is driven imperatively from a
 * `matchMedia('(min-width:1200px)')` listener (not a controlled React
 * prop) so user toggles are preserved between breakpoint events.
 *
 * Single test block to stay under the progressive-auth throttle — same
 * pattern as `schedule-today-disclosure.spec.ts`.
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

test("discover filter disclosure — narrow collapses, desktop opens (MT-102)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Narrow (below the 1200 breakpoint) → collapsed on mount.
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto("/discover");
  const disclosure = page.locator("details.unified-filter-panel");
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute("open", "");

  // Panel body (e.g. sort select) is hidden while collapsed.
  await expect(page.locator("#unified-filter-sort")).toBeHidden();

  // Clicking the summary expands it + reveals the body.
  await page.locator("summary.unified-filter-summary").click();
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(page.locator("#unified-filter-sort")).toBeVisible();

  // Desktop (≥1200) → open on mount, body visible without interaction.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/discover");
  await expect(disclosure).toBeVisible();
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(page.locator("#unified-filter-sort")).toBeVisible();

  // Active-filter counter: summary omits "(N active)" on defaults,
  // reflects the count once URL filters apply.
  const summary = page.locator("summary.unified-filter-summary");
  await expect(summary).toHaveText(/^\s*Filters\s*$/);

  await page.goto(
    "/discover?types=exercise&sort=most_starred&is_forked=true",
  );
  await expect(summary).toContainText("(3 active)");
});
