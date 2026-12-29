import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Originally Phase 19 regression for the UnifiedFilterBar + RepoRow
 * rollout. Rewritten 2026-04-24 under Library + Filter Rework Phases C
 * (hub → UnifiedFilterPanel), D (/library/{type} pages deleted), and F
 * (/starred → UnifiedFilterPanel).
 *
 * Current coverage:
 *   - `/library` hub renders `.unified-filter-panel` (Phase C) with a
 *     `<details>` disclosure at narrow viewports.
 *   - `/discover` renders `.unified-filter-panel` (Phase B rename).
 *   - `/starred` renders `.unified-filter-panel` (Phase F).
 *   - `/users/qa-user` renders `.asset-type-nav` (Phase 39) alongside
 *     `.unified-filter-bar` until Phase G migrates it.
 *   - RepoRow invariant: every list surface renders `.repo-row`,
 *     never the legacy `article.asset-card` grid.
 *   - Type-specific row icons on repo detail routes
 *     (`/users/:u/workouts/:s`, `/users/:u/programs/:s`) verified
 *     indirectly via the hub — types filter isolates one icon per row.
 */

const DEV_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];
const DEV_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

test.describe.configure({ mode: "serial", retries: 2 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    /* best-effort */
  }
});

test.beforeEach(async () => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    /* best-effort */
  }
  await new Promise((r) => setTimeout(r, 1000));
});

test("filter primitives render on every list surface post-Phase-C/D", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_SERVER_IGNORES]);

  // Narrow viewport ensures the panel's collapsible summary is visible.
  await page.setViewportSize({ width: 1024, height: 900 });

  // Phase B + C + F: /library + /discover + /starred render
  // <UnifiedFilterPanel>.
  for (const url of ["/library", "/discover", "/starred"]) {
    await page.goto(url);
    const panel = page.locator(".unified-filter-panel").first();
    await expect(
      panel,
      `expected ${url} to render .unified-filter-panel`,
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      panel.locator("summary.unified-filter-summary"),
      `expected ${url} to render the unified-filter summary row`,
    ).toBeVisible();
  }

  // Phase 39: user profile uses <AssetTypeNav> — 4 equal-width link
  // tabs. Phase G (pending) will add <UnifiedFilterPanel> alongside.
  await page.goto("/users/qa-user");
  const nav = page.locator(".asset-type-nav");
  await expect(
    nav,
    "expected /users/qa-user to render .asset-type-nav",
  ).toBeVisible({ timeout: 10_000 });
  const navTabs = nav.locator(".asset-type-nav-tab");
  await expect(navTabs).toHaveCount(4);
  const activeTab = nav.locator(
    '.asset-type-nav-tab[aria-current="page"]',
  );
  await expect(activeTab).toHaveCount(1);
  await expect(activeTab).toHaveText("Exercises");

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});

test("list pages render one-row-per-item (MT-68, MT-84, MT-85, MT-86)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_SERVER_IGNORES]);

  // Library hub — seeded large-corpus guarantees ≥ 1 row.
  await page.goto("/library");
  await expect(
    page.getByRole("heading", { level: 1, name: "Library" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".repo-row").first()).toBeVisible({
    timeout: 10_000,
  });
  const hubRows = await page.locator(".repo-row").count();
  expect(hubRows).toBeGreaterThan(0);
  await expect(page.locator("article.asset-card")).toHaveCount(0);

  // Discover renders rows inside the virtualized grid.
  await page.goto("/discover");
  const discoverGrid = page.locator(".discover-grid");
  await expect(discoverGrid).toBeVisible({ timeout: 10_000 });
  await expect(discoverGrid.locator(".repo-row").first()).toBeVisible({
    timeout: 10_000,
  });

  // MT-85: user profile + starred render RepoRow rows, never the
  // legacy asset-card grid.
  await page.goto("/users/qa-user");
  await expect(page.locator(".repo-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator("article.asset-card")).toHaveCount(0);

  await page.goto("/starred");
  await expect(page.locator(".repo-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator("article.asset-card")).toHaveCount(0);

  // MT-86: type-specific listing icons — the hub now mixes types, so
  // scope the assertion via the types filter URL param.
  await page.goto("/library?types=workout");
  const firstWorkoutRow = page.locator(".repo-row").first();
  await expect(firstWorkoutRow).toBeVisible({ timeout: 10_000 });
  await expect(
    firstWorkoutRow.locator("svg.lucide-clipboard-list").first(),
  ).toBeVisible();
  await expect(firstWorkoutRow.locator("svg.lucide-git-branch")).toHaveCount(0);

  await page.goto("/library?types=program");
  const firstProgramRow = page.locator(".repo-row").first();
  await expect(firstProgramRow).toBeVisible({ timeout: 10_000 });
  await expect(
    firstProgramRow.locator("svg.lucide-calendar-days").first(),
  ).toBeVisible();
  await expect(firstProgramRow.locator("svg.lucide-git-branch")).toHaveCount(0);

  // MT-84: OWNER role badge on qa-user's own rows across every
  // list surface.
  for (const url of ["/discover", "/starred", "/users/qa-user"]) {
    await page.goto(url);
    await expect(page.locator(".repo-row").first()).toBeVisible({
      timeout: 10_000,
    });
    const ownerBadges = page.locator('.repo-row-role[data-role="owner"]');
    await expect(
      ownerBadges.first(),
      `expected at least one OWNER role badge on ${url}`,
    ).toBeVisible();
  }

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});

test("/log detail rows are full-row links (MT-63)", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_SERVER_IGNORES]);

  await page.goto("/log");
  const firstLoggedDay = page
    .locator(".log-hub-calendar-cell[data-has-logs='true']")
    .first();
  await expect(firstLoggedDay).toBeVisible({ timeout: 10_000 });
  await firstLoggedDay.click();

  const detailRow = page
    .locator(".log-hub-calendar-detail-item[data-log='true']")
    .first();
  await expect(detailRow).toBeVisible({ timeout: 10_000 });

  const link = detailRow.locator("a.log-hub-calendar-detail-row");
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/log\/\d+/);

  await expect(
    detailRow.getByRole("link", { name: /^view$/i }),
  ).toHaveCount(0);

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});
