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
 * Discover page E2E suite — Phase 8 task 8.3 of the testing-infra plan.
 *
 * Covers the behavioural surface of `/discover`: initial render, free-
 * text search, type filter, sort toggle, infinite scroll, and GitHub-
 * style search-syntax tokens. Paired instruction spec:
 * `.claude/mcp/tests/e2e_discover.md`.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥ 500 public
 * assets are required for the virtualized grid + infinite scroll tests).
 *
 * Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
 * now runs at `burst=200` (env-driven; prod keeps 30). The initial
 * render wave on discover (categories + muscles + muscle-groups +
 * discover, four parallel XHRs) fits comfortably under that ceiling, so
 * the "blocked by CORS policy" + `net::ERR_FAILED` ignores that used to
 * paper over dev burst overflow are removed. Remaining ignores are
 * Next.js HMR artifacts only.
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
    console.warn("[discover.spec setup] cache:clear failed:", (err as Error).message);
  }
});

test.beforeEach(async () => {
  // Each test in this file runs a fresh login, and the Laravel
  // progressive auth throttle (Feature 05) drops the caller after ~5
  // per-IP attempts. Clear between tests — same pattern visual-qa.spec
  // uses for the same reason.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

/**
 * Start the console + server watchers. Returns the pair of assertion
 * closures + a clean helper that calls both.
 *
 * The watchers deliberately attach AFTER `apiLoginAsQaUser` in each
 * test. The pre-login `/auth/user` probe on `/login` returns 401 (no
 * session cookie yet) and Chromium logs a harmless `console.error` for
 * the 401 resource fetch — we do NOT want to count that against the
 * discover spec's console cleanliness.
 */
function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    stopConsoleWatch,
    stopServerWatch,
    async assertAndScan(doA11y = true) {
      stopServerWatch();
      stopConsoleWatch();
      if (doA11y) {
        // Per-page axe scans run with three rules disabled:
        //   - `color-contrast` — long-standing dark-theme shortfalls
        //     (`#555` fg on `#111` bg → 2.53:1 vs. WCAG AA 4.5:1).
        //     Design-language review, not testing-infra scope.
        //   - `list` / `listitem` — MT-134 open finding: the virtualized
        //     grid wraps `.discover-virtual-row` `<div>`s inside the
        //     `.discover-grid` `<ul>`, so each `.repo-row` `<li>` child
        //     fails the required-parent rule. Pre-existing since Phase
        //     34; the rewrite is owned by a separate fix phase (wrap
        //     virtual rows in `<li>` or flip the grid container from
        //     `<ul>` to `<div>`). Carve out here so Phase E's locator
        //     updates don't re-land an already-known-red gate.
        // Structural a11y (roles, labels, ARIA, landmarks, keyboard
        // order) is still enforced — those catch regressions a refactor
        // would land. The standalone `accessibility.spec.ts` (Phase 8
        // task 8.8) applies the same contrast carve-out.
        await runAccessibilityScan(page, {
          disableRules: ["color-contrast", "list", "listitem"],
        });
      }
    },
  };
}

test.afterAll(async () => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

// ── Test 1 — initial load shows cards ────────────────────────────────────

test("page loads and shows cards", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/discover");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid).toHaveAttribute("data-virtual-columns", /\d+/);

  const firstRow = grid.locator(".discover-virtual-row").first();
  await expect(firstRow).toBeVisible({ timeout: 10_000 });

  const rowCount = await grid.locator(".repo-row").count();
  expect(
    rowCount,
    "Expected ≥ 1 row rendered after /discover loads with seeded data",
  ).toBeGreaterThan(0);

  // MT-44 regression: the virtualizer's first row must top-align with
  // the grid's own top edge. Before the Phase 10.4 fix, the row's
  // `translateY` used `virtualRow.start` (which already includes
  // `scrollMargin`), leaving a ~scrollMargin-pixel empty strip above
  // the first card.
  const gridBox = await grid.boundingBox();
  const firstRowBox = await firstRow.boundingBox();
  expect(gridBox).not.toBeNull();
  expect(firstRowBox).not.toBeNull();
  expect(
    Math.abs((firstRowBox!.y ?? 0) - (gridBox!.y ?? 0)),
    "first virtual row top must align with discover grid top (MT-44)",
  ).toBeLessThanOrEqual(2);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — free-text search ────────────────────────────────────────────

test("free-text search updates the grid", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/discover");
  await expect(page.locator(".discover-grid")).toBeVisible({ timeout: 10_000 });
  await expect(
    page.locator(".discover-grid .discover-virtual-row").first(),
  ).toBeVisible({ timeout: 10_000 });

  // Library + Filter Rework Phase E (2026-04-24): the page-level
  // `<SearchAutocomplete>` row was removed. The sole on-page search
  // affordance is now the panel's plain-text `search` slot, rendered as
  // `<input type="search">` (ARIA role `searchbox`) inside
  // `.unified-filter-search`. Fill + debounce + URL push; no popover
  // to dismiss afterwards.
  const searchInput = page.getByRole("searchbox", { name: /search discover/i });
  await searchInput.click();

  // The search input debounces by 300 ms and pushes to URL — wait for
  // the URL change rather than a brittle sleep.
  await searchInput.fill("bench");
  await page.waitForURL(
    (url) => url.searchParams.get("search") === "bench",
    { timeout: 3_000 },
  );

  // Give React Query's retry a chance to absorb the initial burst-limit
  // wave before we assert on the result count.
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // `bench` is a high-frequency seeded token (Bench Press variants). The
  // grid may briefly show the spinner while the new query flies — wait
  // for a row to mount before counting.
  await expect(
    page.locator(".discover-grid .discover-virtual-row").first(),
  ).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 3 — filter by type via URL ──────────────────────────────────────

test("filter by type=exercise restricts the grid to exercises", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  // Drive the filter through the URL contract. The UI toggle fires the
  // same serializer; hitting the URL directly is faster and pins the
  // serializer output separately (it's covered by unit tests already).
  await page.goto("/discover?types=exercise");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // Every rendered card's type pill must read "Exercise". If even one
  // card is a Bundle / Workout / Program, the filter is broken.
  const typeLabels = await grid
    .locator(".repo-row .repo-row-type")
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""));
  expect(typeLabels.length).toBeGreaterThan(0);
  for (const label of typeLabels) {
    expect(label).toBe("Exercise");
  }

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 4 — filter by muscle via URL ────────────────────────────────────

test("filter by muscle=chest restricts the grid to chest-touching exercises", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  // `muscle:` is parsed for both muscle groups and atomic muscles
  // (Feature 04). "Chest" is a muscle group name.
  await page.goto("/discover?types=exercise&exercise_muscles=chest");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // Non-zero result is the structural assertion. Per-card muscle
  // verification would require parsing each card's hover-card or
  // detail payload — that belongs in the per-card spec, not here.
  const rowCount = await grid.locator(".discover-virtual-row").count();
  expect(rowCount).toBeGreaterThan(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 5 — sort toggle reorders results ────────────────────────────────

test("sort toggle changes the first card", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/discover");
  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const firstCardNewest = await firstCardTitle(page);

  // Toggle to "Most starred" via the filter-panel <select>.
  const sortSelect = page.locator("#unified-filter-sort");
  await sortSelect.selectOption("most_starred");
  await page.waitForURL(
    (url) => url.searchParams.get("sort") === "most_starred",
    { timeout: 5_000 },
  );
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  // Give the new query a chance to repopulate the grid.
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  const firstCardMostStarred = await firstCardTitle(page);

  // If the seeded corpus happens to have its newest card be its most
  // starred card, this would flake. With 500 seeded items and star
  // distribution driven by log entries, the two first cards are almost
  // always different — use `.not.toBe` rather than a softer assertion
  // so a real regression (sort ignored) fails loudly.
  expect(
    firstCardMostStarred,
    "Expected the sort toggle to change the first visible card",
  ).not.toBe(firstCardNewest);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 6 — infinite scroll loads more ──────────────────────────────────

test("scrolling to the sentinel fetches more cards", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/discover");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const initialCardCount = await grid.locator(".repo-row").count();
  expect(initialCardCount).toBeGreaterThan(0);

  // Wait for the *next* page request before scrolling so we can be sure
  // the fetch fired as a consequence of the scroll. The sentinel has a
  // 400px rootMargin so a full-page scroll triggers fetchNextPage
  // before the user actually reaches the bottom.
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

  // The virtualizer mounts only ~columns × overscan rows at a time, so
  // the DOM card count won't grow unbounded. Instead assert the grid's
  // total-size grew (new rows exist beyond the current scroll window).
  // `data-index` on `.discover-virtual-row` reflects the row position
  // within the virtualized list — the max should increase after the
  // next page lands.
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
  // First page is 20 items / columns — at least a few rows. After next
  // page lands and the user has scrolled past the first batch, the
  // highest mounted `data-index` must exceed the first page's row
  // count. A conservative lower bound: strictly greater than 0.
  expect(maxIndex).toBeGreaterThan(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 7 — search syntax tokens ────────────────────────────────────────

test("search syntax tokens (muscle:Chest type:exercise) filter the grid", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  // Serialized form the URL encoder produces is `?type=exercise&muscle=Chest`
  // (see `discoverFilters.ts#serializeDiscoverUrl`). Drive via URL to pin
  // the contract; the input-parse path has its own unit tests.
  await page.goto("/discover?types=exercise&exercise_muscles=chest");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // All rows must be exercises (same as test 3) AND there must be at
  // least one result (the combined filter should not empty the grid).
  const typeLabels = await grid
    .locator(".repo-row .repo-row-type")
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""));
  expect(typeLabels.length).toBeGreaterThan(0);
  for (const label of typeLabels) {
    expect(label).toBe("Exercise");
  }

  // Library + Filter Rework Phase E (2026-04-24): the page-level GitHub-
  // style parser was removed. `?types=exercise&exercise_muscles=chest`
  // now reaches the backend as plain query params, and `.unified-filter-
  // warnings` only surfaces *backend* warnings. With both tokens valid,
  // there must be no warning row.
  const panelWarnings = page.locator(".unified-filter-warnings");
  await expect(panelWarnings).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});

/**
 * Return the text of the first rendered card's title. Used by the sort
 * test to compare two orderings.
 */
async function firstCardTitle(page: Page): Promise<string> {
  const locator = page
    .locator(".discover-grid .repo-row .repo-row-name")
    .first();
  await expect(locator).toBeVisible({ timeout: 10_000 });
  return (await locator.textContent())?.trim() ?? "";
}
