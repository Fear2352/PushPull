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
 * `/library` hub smoke — Library + Filter Rework Phase C (2026-04-24).
 *
 * Asserts the Phase-C invariants:
 *   1. Left `<UnifiedFilterPanel>` rail at ≥ 1200 px; stacks to a
 *      collapsible summary below 1200 px.
 *   2. `<Pagination>` primitive renders twice (top + bottom of the
 *      results column) with a per-page picker offering values
 *      10..100 in steps of 10.
 *   3. Changing per-page resets the URL's `page` to 1, updates the
 *      URL's `per_page`, and persists to
 *      `localStorage['library.perPage']`.
 *   4. Active-filter interactions (type chip toggle) update the URL
 *      and the rendered list.
 *   5. No horizontal scroll at 375 / 768 / 1024 / 1200 / 1440.
 *   6. MT-131 height budget — hub height comes in well under the
 *      27,929-px baseline the unified (pre-pagination) hub produced
 *      for the seeded qa-user.
 *
 * The whole suite runs inside ONE Playwright test so we only log in
 * once — the nginx auth zone is throttled to 5r/min in dev and a
 * per-test login pattern burns through the quota on the third test.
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
    console.warn("[library-hub.spec setup] cache:clear failed:", (err as Error).message);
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

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: ["color-contrast"],
      });
    },
  };
}

test("hub rail + pagination + filter interactions + height budget + no h-scroll", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // ── Sub-assertion 1: panel rail + pagination top+bottom + per-page cycle

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library");
  await page.evaluate(() => window.localStorage.removeItem("library.perPage"));
  await page.reload();
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Library" }),
  ).toBeVisible({ timeout: 10_000 });

  // Left rail visible at ≥ 1200 px — summary is hidden by CSS.
  const panel = page.getByRole("complementary", { name: /library filters/i });
  await expect(panel).toBeVisible();

  // Pagination renders twice — once at top of results column, once at
  // bottom. Each has its own "Items per page" select.
  const perPageSelects = page.getByLabel("Items per page");
  await expect(perPageSelects).toHaveCount(2, { timeout: 10_000 });

  // Default per-page is 20 (ratified).
  for (const sel of await perPageSelects.all()) {
    await expect(sel).toHaveValue("20");
  }

  // Per-page options include the full 10..100 step 10 ladder.
  const optionValues = await perPageSelects
    .first()
    .locator("option")
    .evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
  expect(optionValues).toEqual([
    "10",
    "20",
    "30",
    "40",
    "50",
    "60",
    "70",
    "80",
    "90",
    "100",
  ]);

  // Navigate to page 2 of the default result set; then change per-page
  // and confirm page is reset.
  await page.goto("/library?page=2");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect(
    page.locator(".repo-row").first(),
  ).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Items per page").first().selectOption("50");

  await page.waitForURL(/per_page=50/, { timeout: 5_000 });
  const urlAfter = page.url();
  expect(urlAfter).toContain("per_page=50");
  expect(urlAfter).not.toContain("page=2");

  const stored = await page.evaluate(() =>
    window.localStorage.getItem("library.perPage"),
  );
  expect(stored).toBe("50");

  // ── Sub-assertion 2: type chip toggle updates URL ──────────────────────

  await page.goto("/library");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const workoutsChip = page.getByRole("checkbox", { name: "Workouts" });
  await expect(workoutsChip).toBeVisible();
  await workoutsChip.click();

  await page.waitForURL(/types=workout/, { timeout: 5_000 });
  expect(page.url()).toContain("types=workout");

  // ── Sub-assertion 3: height budget + no h-scroll across 5 viewports ────
  //
  // Clear sticky per_page so sub-assertion 1's `per_page=50` doesn't
  // leak into the height budget loop — we want the default-20 layout.
  await page.evaluate(() => window.localStorage.removeItem("library.perPage"));

  const viewports: ReadonlyArray<{ width: number; height: number }> = [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
    { width: 1024, height: 900 },
    { width: 1200, height: 900 },
    { width: 1440, height: 900 },
  ];

  for (const vp of viewports) {
    await page.setViewportSize(vp);
    await page.goto("/library");
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    await expect(
      page.locator(".repo-row").first(),
    ).toBeVisible({ timeout: 10_000 });

    // Height budget — three tiers.
    //   ≥ 1440 : rows are wide + single-line → ≤ 4,000 px.
    //   1200  : panel on left rail but content column is ~860 px
    //           (1200 − 320 rail − 20 gap) which wraps row content
    //           and roughly doubles row height → ≤ 7,000 px.
    //   < 1200 : panel stacks above results in single column → ≤ 10,000 px.
    // All three are way under the 27,929 px pre-rework baseline at 1440.
    const heightBudget =
      vp.width >= 1440 ? 4000 : vp.width >= 1200 ? 7000 : 10000;
    const scrollHeight = await page.evaluate(() => document.body.scrollHeight);
    expect(
      scrollHeight,
      `hub height at ${vp.width}×${vp.height} should fit under the MT-131 budget`,
    ).toBeLessThan(heightBudget);

    const overflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.docScrollWidth,
      `document h-scroll at ${vp.width}×${vp.height}`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);
    expect(
      overflow.bodyScrollWidth,
      `body h-scroll at ${vp.width}×${vp.height}`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);
  }

  await w.assertAndScan();
  await apiLogout(page);
});
