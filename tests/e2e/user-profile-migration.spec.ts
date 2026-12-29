import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * `/users/:username` post-migration shape — Library + Filter Rework
 * Phase G (2026-04-24).
 *
 * Phase G dropped the per-tab `<AssetTypeNav>` + the four per-type
 * `getUser*` fetchers and mounted the `<UnifiedFilterPanel>` left rail
 * (matching library hub's shape) on top of the new public
 * `GET /users/{username}/library` route.
 *
 * Asserts the Phase-G invariants:
 *   1. `/users/qa-user` at 1440 renders `<UnifiedFilterPanel>` left
 *      rail inside a `.library-layout` grid (mirrors library hub).
 *   2. The old `<AssetTypeNav>` is gone — no `.asset-type-nav` anywhere
 *      on the profile surface.
 *   3. Multi-select types chip toggle → URL `?types=<kinds>` sync.
 *   4. Sort change → URL `?sort=<sort>` sync.
 *   5. Pagination primitive renders at top AND bottom when there are
 *      results (mirrors library hub's pattern).
 *   6. Own-profile view (qa-user logged in viewing /users/qa-user)
 *      mounts the `isLibrary` pill row + the `visibility` select.
 *   7. At 375 the rail stacks below content — panel's `<details>` is
 *      collapsed and the summary row is visible.
 *   8. No console errors from the migration.
 *
 * Viewer gating across own / different-authed / unauth is covered in
 * `__tests__/app/users/UserProfileClient.test.tsx` (vitest) with
 * mocked viewers — the current frontend `(app)` layout wraps every
 * route in `<RequireAuth>`, so unauth viewers redirect to `/login`
 * and can't be exercised from E2E. Backend access-control for
 * unauth + different-user viewers is exhaustively pinned in
 * `UserProfileLibraryIndexTest.php` (11 access-control scenarios).
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch (err) {
    console.warn(
      "[user-profile-migration.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.afterAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // Best-effort.
  }
});

test("own-profile: panel rail + isLibrary + visibility slots + URL sync + no AssetTypeNav", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);

  // --- 1. Panel + layout at 1440 -------------------------------------
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/users/qa-user");

  await expect(
    page.getByRole("heading", { level: 1, name: "@qa-user" }),
  ).toBeVisible({ timeout: 10_000 });

  const layout = page.locator(".library-layout");
  await expect(layout).toBeVisible();

  const panel = page.locator(".unified-filter-panel").first();
  await expect(panel).toBeVisible();

  // --- 2. No `<AssetTypeNav>` on profile any more --------------------
  await expect(page.locator(".asset-type-nav")).toHaveCount(0);

  // --- 3. Types slot renders 4 chips; toggle → URL sync --------------
  const typeGroup = panel.getByRole("group", { name: /asset types/i });
  await expect(typeGroup).toBeVisible();
  await expect(typeGroup.getByRole("checkbox")).toHaveCount(4);

  await typeGroup.getByRole("checkbox", { name: /Workouts/i }).click();
  await expect
    .poll(() => new URL(page.url()).search)
    .toMatch(/types=workout/);

  // Reset for downstream assertions.
  await page.goto("/users/qa-user");

  // --- 4. Sort select → URL sync -------------------------------------
  const sortSelect = panel.getByLabel("Sort", { exact: true });
  await sortSelect.selectOption("alphabetical");
  await expect
    .poll(() => new URL(page.url()).search)
    .toMatch(/sort=alphabetical/);
  await page.goto("/users/qa-user");

  // --- 6. Own-profile unlocks: isLibrary pill row + visibility select
  await expect(
    panel.getByRole("group", { name: /library scope/i }),
  ).toBeVisible();
  await expect(panel.getByLabel("Visibility", { exact: true })).toBeVisible();

  // --- 5. Pagination renders top + bottom when results > 0 -----------
  // qa-user's seeded corpus guarantees at least one row.
  const perPageSelects = page.getByLabel("Items per page");
  await expect(perPageSelects).toHaveCount(2, { timeout: 10_000 });

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});

test("own-profile at 375: collapsible summary visible, panel details collapsed", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/users/qa-user");

  await expect(
    page.getByRole("heading", { level: 1, name: "@qa-user" }),
  ).toBeVisible({ timeout: 10_000 });

  const details = page.locator(".unified-filter-panel").first();
  await expect(details).toBeVisible();
  await expect(details.locator("summary.unified-filter-summary")).toBeVisible();
  expect(
    await details.evaluate((el) => (el as HTMLDetailsElement).open),
  ).toBe(false);

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});
