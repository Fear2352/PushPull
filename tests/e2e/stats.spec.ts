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
 * Stats page E2E suite — Phase 8 task 8.7 of the testing-infra plan.
 *
 * Covers: page loads with heatmap + date-range selector, heatmap has
 * non-zero data (seeder verification), date-range filter re-queries
 * without JS errors. The companion instruction spec
 * (`.claude/mcp/tests/e2e_stats.md`) carries the visual / judgment
 * items (colour intensity, region click feedback, tooltip placement).
 *
 * Depends on: `make dev-up` + `make seed-large-corpus`. The seeder
 * spreads 60 logs / 630 set-rows across all 16 muscle groups so the
 * heatmap has non-zero volume in every region and the "heatmap has
 * data" assertion holds regardless of the active date range.
 *
 * a11y: `color-contrast` disabled — same rationale as discover +
 * library specs (pre-existing design-system contrast issue tracked
 * separately in the Phase 8 audit follow-ups). The full-page axe scan
 * with contrast enabled lives in `accessibility.spec.ts`.
 *
 * The `<path aria-label="weighted volume …">` pattern used by the
 * muscle heatmap trips axe's `aria-prohibited-attr` rule because
 * `<path>` has no implicit role that permits aria-label. The project
 * relies on the parent `<svg role="img">` to expose the label to
 * screen readers; the individual path labels are belt-and-braces
 * announcements. Disable that rule in this spec too to avoid re-
 * flagging a design-language decision — see Phase A Phase 6 audit
 * entry (visual-qa step 2 § a11y deferral).
 */

// Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
// burst=200 absorbs the stats fan-out, so the CORS / net::ERR_FAILED /
// 503 allow-lists are gone. Next.js HMR artifacts remain.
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
    console.warn("[stats.spec setup] cache:clear failed:", (err as Error).message);
  }
});

test.beforeEach(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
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
        disableRules: ["color-contrast", "aria-prohibited-attr"],
      });
    },
  };
}

// ── Test 1 — page loads with heatmap and date-range selector ─────────────

test("stats page loads with heatmap and date-range selector", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/stats");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Stats" }),
  ).toBeVisible({ timeout: 10_000 });

  // Date-range group with 6 preset chips.
  const rangeGroup = page.getByRole("group", { name: /date range/i });
  await expect(rangeGroup).toBeVisible();
  for (const label of ["Day", "Week", "Month", "Quarter", "Year", "All"]) {
    await expect(rangeGroup.getByRole("button", { name: label })).toBeVisible();
  }

  // Default preset is "Month" — `aria-pressed="true"`.
  await expect(
    rangeGroup.getByRole("button", { name: "Month" }),
  ).toHaveAttribute("aria-pressed", "true");

  // Front + back SVG silhouettes.
  await expect(
    page.getByRole("img", { name: /front body muscle volume heatmap/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /back body muscle volume heatmap/i }),
  ).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — heatmap has non-zero data ───────────────────────────────────

test("heatmap shows non-zero weighted volume in at least one muscle group", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  // Use `range=all` so the assertion doesn't depend on the current
  // month's log activity. The seeder spreads logs over the last 6
  // months; a tight window like the default "month" may miss some.
  await page.goto("/stats?range=all");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const regionCount = await page.locator(".muscle-heatmap-region").count();
  expect(
    regionCount,
    "Expected ≥ 16 muscle-heatmap-region paths across front + back silhouettes",
  ).toBeGreaterThanOrEqual(16);

  const regionLabels = await page
    .locator(".muscle-heatmap-region")
    .evaluateAll((paths) =>
      (paths as SVGPathElement[]).map(
        (p) => p.getAttribute("aria-label") ?? "",
      ),
    );
  const volumes = regionLabels
    .map((label) => label.match(/weighted volume\s+([\d.]+)/i))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => parseFloat(m[1]));

  const nonZeroCount = volumes.filter((v) => v > 0).length;
  expect(
    nonZeroCount,
    "Expected the seeded corpus to fire volume into ≥ 1 muscle group. Did `make seed-large-corpus` run?",
  ).toBeGreaterThan(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 3 — Phase 34.2: range selector collapses to a Select at ≤900 ────

test("range selector renders as Select dropdown at 375 viewport (MT-96)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stats");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Stats" }),
  ).toBeVisible({ timeout: 10_000 });

  // Phase 34.2 closes MT-96: at ≤900 px the pill-button group is
  // replaced by a canonical `<Select>` dropdown to stop the ragged
  // two-row wrap. The Radix Select trigger exposes `role="combobox"`.
  const selectTrigger = page
    .locator(".stats-range-selector .ui-select-trigger")
    .first();
  await expect(selectTrigger).toBeVisible();
  await expect(selectTrigger).toHaveRole("combobox");

  // The pill-button variant must not render at this viewport.
  await expect(page.locator(".stats-range-chip")).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 4 — Phase 34.3: exercise row break order flipped (MT-98) ────────

test("exercise-performance row: sort stays with title, search wraps below at 900", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.setViewportSize({ width: 900, height: 900 });
  // `range=all` guarantees the exercise list renders even on an empty
  // current month, so `.stats-exercise-header` is present.
  await page.goto("/stats?range=all");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const layout = await page.evaluate(() => {
    const r = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { y: Math.round(b.y), w: Math.round(b.width) };
    };
    return {
      title: r(".stats-exercise-title"),
      sort: r(".stats-exercise-sort"),
      search: r(".stats-exercise-search"),
    };
  });

  expect(layout.title, "title visible").not.toBeNull();
  expect(layout.sort, "sort visible").not.toBeNull();
  expect(layout.search, "search visible").not.toBeNull();

  // Phase 34.3 closes MT-98: sort shares row 1 with the header title
  // (their top-edges are within a small tolerance), while the search
  // input wraps to row 2 strictly below both of them.
  const titleY = layout.title!.y;
  const sortY = layout.sort!.y;
  const searchY = layout.search!.y;
  expect(
    Math.abs(sortY - titleY),
    "sort and title share row 1 within 20 px",
  ).toBeLessThanOrEqual(20);
  expect(
    searchY,
    "search is on a later row than title + sort",
  ).toBeGreaterThan(Math.max(titleY, sortY) + 8);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 5 — date range filter updates URL and re-queries heatmap ────────

test("date range chip click updates URL and re-queries without errors", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/stats");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const rangeGroup = page.getByRole("group", { name: /date range/i });

  // Click "Week" and wait for the URL to reflect the switch. The range
  // selector calls `router.replace` so URL updates without a full nav.
  await rangeGroup.getByRole("button", { name: "Week" }).click();
  await page.waitForURL(
    (url) => url.searchParams.get("range") === "week",
    { timeout: 5_000 },
  );
  await expect(
    rangeGroup.getByRole("button", { name: "Week" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    rangeGroup.getByRole("button", { name: "Month" }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // After the switch, the heatmap must still be visible (the query
  // resolved, no render error). Region count lower bound unchanged.
  await expect(
    page.getByRole("img", { name: /front body muscle volume heatmap/i }),
  ).toBeVisible();
  const regionCount = await page.locator(".muscle-heatmap-region").count();
  expect(regionCount).toBeGreaterThanOrEqual(16);

  await w.assertAndScan();
  await apiLogout(page);
});
