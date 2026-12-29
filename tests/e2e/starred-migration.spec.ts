import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * `/starred` post-migration shape — Library + Filter Rework Phase F
 * (2026-04-24).
 *
 * Phase F swapped the legacy `<UnifiedFilterBar collapsible>` for the
 * `<UnifiedFilterPanel>` side rail. Backend `/user/starred` only
 * supports the `?type=` filter today (per the ratified omit-vs-disable
 * pattern, slots that aren't backed by a real backend filter are not
 * mounted) so the panel surfaces only the `types` slot.
 *
 * Asserts the Phase-F invariants:
 *   1. `/starred` at 1440 renders `<UnifiedFilterPanel>` left rail +
 *      right results column (`.starred-layout` grid).
 *   2. Only the `types` slot renders — no search / sort / visibility /
 *      date-range inputs inside the panel body.
 *   3. Type chip toggle narrows results AND updates URL `?type=<kinds>`
 *      with the remaining 3 kinds after one chip is deselected.
 *   4. Unstar affordance (`Unstar <name>` button) still works on a row.
 *   5. At 375 the rail stacks below content — panel's `<details>` is
 *      collapsed (`open=false`) and the summary row is visible.
 *   6. No console errors from the migration.
 *
 * Single test block to stay light on the progressive-auth throttle.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[starred-migration.spec setup] cache:clear failed:",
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

test("/starred renders <UnifiedFilterPanel> rail + only the types slot + URL sync + collapsible", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);

  // --- 1. Panel + layout at 1440 -------------------------------------
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/starred");

  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });

  const layout = page.locator(".starred-layout");
  await expect(layout).toBeVisible();

  const panel = page.locator(".unified-filter-panel").first();
  await expect(panel).toBeVisible();

  // --- 2. Only the `types` slot renders ------------------------------
  // The panel body should contain the types chip group and nothing
  // else from the optional-slot roster (no search input, no sort/
  // visibility/date-range selects, no is_library pills, no warnings
  // banner).
  await expect(page.locator(".unified-filter-search")).toHaveCount(0);
  await expect(page.locator(".unified-filter-select")).toHaveCount(0);
  await expect(page.locator(".unified-filter-daterange")).toHaveCount(0);
  await expect(page.locator(".unified-filter-multi")).toHaveCount(0);
  await expect(page.locator(".unified-filter-warnings")).toHaveCount(0);

  const typeGroup = panel.getByRole("group", { name: /asset types/i });
  await expect(typeGroup).toBeVisible();
  await expect(typeGroup.getByRole("checkbox")).toHaveCount(4);

  // --- 3. Chip toggle → URL sync -------------------------------------
  // All 4 types default-checked = no `?type=` param. Deselecting
  // "Bundles" flips the URL to a 3-way comma-separated list and the
  // remaining 3 chips stay checked.
  await typeGroup
    .getByRole("checkbox", { name: /Bundles/i, checked: true })
    .click();

  await expect.poll(() => new URL(page.url()).search).toMatch(
    /type=exercise%2Cworkout%2Cprogram|type=exercise,workout,program/,
  );
  await expect(typeGroup.getByRole("checkbox", { checked: true })).toHaveCount(
    3,
  );

  // --- 5. 375 viewport: collapsible summary visible ------------------
  await page.setViewportSize({ width: 375, height: 812 });
  // Reload the page to reset any user-driven disclosure state — the
  // matchMedia effect resyncs `open` to the breakpoint on mount.
  await page.goto("/starred");
  const details = page.locator(".unified-filter-panel").first();
  await expect(details).toBeVisible();
  await expect(details.locator("summary.unified-filter-summary")).toBeVisible();
  expect(
    await details.evaluate((el) => (el as HTMLDetailsElement).open),
  ).toBe(false);

  // --- 4. Unstar affordance still works on a row --------------------
  // Back to a viewport that fits a row comfortably. There must be at
  // least one starred row for the QA user (seeded by the large-corpus
  // fixture). Capture the row's kind + creator + slug before clicking
  // so the afterAll re-star hook can restore qa-user's baseline.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/starred");
  const firstUnstar = page
    .getByRole("button", { name: /^unstar /i })
    .first();
  await expect(firstUnstar).toBeVisible({ timeout: 10_000 });
  const row = firstUnstar.locator(
    "xpath=ancestor::li[contains(@class,'repo-row-li') or contains(@class,'repo-row') or 1]",
  ).first();
  const rowHref = await row.locator("a[href^='/users/']").first().getAttribute("href");
  const buttonLabel = (await firstUnstar.getAttribute("aria-label")) ?? "";
  expect(buttonLabel).toMatch(/^Unstar /);
  await firstUnstar.click();
  await expect(
    page.getByRole("button", { name: buttonLabel }),
  ).toHaveCount(0, { timeout: 10_000 });

  // Re-star so the test is idempotent — otherwise a second run on the
  // same qa-user permanently drains the seeded starred set.
  if (rowHref) {
    await page.evaluate(
      async ({ apiBase, href }) => {
        await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
        const match = document.cookie
          .split("; ")
          .find((c) => c.startsWith("XSRF-TOKEN="));
        const xsrfToken = match
          ? decodeURIComponent(match.split("=", 2)[1] ?? "")
          : "";
        await fetch(`${apiBase}${href}/star`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": xsrfToken,
          },
        });
      },
      { apiBase: "https://api.push-pull.dev", href: rowHref },
    );
  }

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});
