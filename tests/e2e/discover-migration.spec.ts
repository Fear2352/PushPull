import { test, expect, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  runAccessibilityScan,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * `/discover` post-migration shape — Library + Filter Rework Phase E
 * (2026-04-24).
 *
 * Phase E removed the top `<SearchAutocomplete>` row + the GitHub-style
 * token parser from the discover page and mounted the panel's plain-
 * text `search` slot as the sole on-page search affordance. Phase B
 * had already rewired the page's `<DiscoverFilterPanel>` import to
 * `<UnifiedFilterPanel>`; this phase closes the adapter loop + removes
 * the parser render/state.
 *
 * Asserts the Phase-E invariants:
 *   1. Left `<UnifiedFilterPanel>` rail at ≥ 1200 px + virtualized
 *      results right column.
 *   2. No `.discover-search-row` / no page-level `<SearchAutocomplete>`
 *      combobox on the page (the ContentTopBar top-bar combobox is out
 *      of scope — that surface still mounts the parser).
 *   3. Panel's plain-text search narrows results: typing `bench` →
 *      URL `?search=bench` → grid repopulates.
 *   4. Type chip click toggles URL `?types=…` correctly.
 *   5. Muscle chip click (under exercise type-scope) toggles URL
 *      `?exercise_muscles=…` correctly.
 *   6. Backend warnings banner renders inside `.unified-filter-warnings`
 *      when the request emits them (trigger with
 *      `?exercise_muscles=nonexistent`).
 *   7. Virtualized grid still scrolls + `fetchNextPage` sentinel still
 *      fires (Feature 07 invariant — no perf regression).
 *   8. No console errors from dangling parser state.
 *
 * Single test block to stay under the 5r/min progressive-auth throttle
 * (same pattern as library-hub.spec + discover-filter-disclosure.spec).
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
      "[discover-migration.spec setup] cache:clear failed:",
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

// `color-contrast` — dark-theme palette shortfalls tracked in the
//   design-language review, not this phase (same carve-out as
//   discover.spec / accessibility.spec).
// `list` / `listitem` — MT-134 open finding: virtualized grid wraps
//   `.discover-virtual-row` `<div>`s inside the `.discover-grid` `<ul>`,
//   so the `.repo-row` `<li>` children fail the parent-element rule.
//   Pre-existing since Phase 34; not Phase E's scope to fix.
const DISCOVER_A11Y_DISABLES = ["color-contrast", "list", "listitem"] as const;

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: [...DISCOVER_A11Y_DISABLES],
      });
    },
  };
}

test("discover panel rail + plain-text search + filter chips + warnings + virtualization", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // ── 1 + 2. Rail + removed search row ─────────────────────────────────────
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/discover");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // Panel rail visible (summary is hidden by CSS at ≥ 1200 px).
  const panel = page.getByRole("complementary", { name: /discover filters/i });
  await expect(panel).toBeVisible({ timeout: 10_000 });

  // Virtualized grid renders.
  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  // Top-row `<SearchAutocomplete>` + the wrapper div are gone. The only
  // remaining on-page search control is the panel's plain-text slot.
  await expect(page.locator(".discover-search-row")).toHaveCount(0);
  await expect(page.locator(".discover-parser-warnings")).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: /search discover/i }),
  ).toHaveCount(0);

  // ── 3. Plain-text search narrows results ────────────────────────────────
  const searchInput = page.getByRole("searchbox", { name: /search discover/i });
  await expect(searchInput).toBeVisible();
  await searchInput.fill("bench");
  await page.waitForURL(
    (url) => url.searchParams.get("search") === "bench",
    { timeout: 5_000 },
  );
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  // Clear the search so later assertions run against the default feed.
  await searchInput.fill("");
  await page.waitForURL((url) => !url.searchParams.has("search"), {
    timeout: 5_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // ── 4. Type chip toggles ?types= ────────────────────────────────────────
  const workoutChip = page.getByRole("checkbox", { name: "Workout" });
  await expect(workoutChip).toBeVisible();
  await workoutChip.click();
  await page.waitForURL(/types=workout/, { timeout: 5_000 });
  expect(page.url()).toContain("types=workout");

  // Clear the chip so the muscle filter assertion below runs with the
  // exercise chip instead.
  await workoutChip.click();
  await page.waitForURL((url) => !url.searchParams.has("types"), {
    timeout: 5_000,
  });

  // ── 5. Muscle chip toggles ?exercise_muscles= (exercise type-scope) ─────
  // Activate the exercise chip so the exercise group (muscles + categories)
  // renders. Then add a muscle via the multi-select.
  const exerciseChip = page.getByRole("checkbox", { name: "Exercise" });
  await exerciseChip.click();
  await page.waitForURL(/types=exercise/, { timeout: 5_000 });

  const muscleInput = page.getByLabel("Add muscles");
  await expect(muscleInput).toBeVisible();
  await muscleInput.fill("chest");
  const chestOption = page
    .getByRole("option", { name: /^chest$/i })
    .first();
  await expect(chestOption).toBeVisible({ timeout: 3_000 });
  await chestOption.click();
  await page.waitForURL(/exercise_muscles=chest/, { timeout: 5_000 });
  expect(page.url()).toContain("exercise_muscles=chest");

  // ── 6. Backend warnings banner via ?exercise_muscles=nonexistent ────────
  await page.goto(
    "/discover?types=exercise&exercise_muscles=nonexistent-muscle",
  );
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  const warnings = page.locator(".unified-filter-warnings");
  await expect(warnings).toBeVisible({ timeout: 5_000 });

  // ── 7. Virtualized grid + infinite-scroll sentinel (Feature 07) ─────────
  await page.goto("/discover");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  const nextPagePromise = page.waitForResponse(
    (r) =>
      r.url().includes("/discover") &&
      r.request().method() === "GET" &&
      r.status() === 200,
    { timeout: 15_000 },
  );
  await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
  });
  await nextPagePromise;
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  const maxIndex = await grid
    .locator(".discover-virtual-row")
    .evaluateAll((els) =>
      Math.max(
        0,
        ...els.map(
          (el) => Number((el as HTMLElement).dataset.index ?? "0") || 0,
        ),
      ),
    );
  expect(maxIndex).toBeGreaterThan(0);

  // ── 8. Console errors checked by watcher in assertAndScan ────────────────
  await w.assertAndScan();
  await apiLogout(page);
});
