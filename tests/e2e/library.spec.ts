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
 * Library page E2E suite — originally Phase 8.5 of the testing-infra
 * plan; rewritten 2026-04-24 under Library + Filter Rework Phase C
 * when the hub collapsed onto the new `/library` backend endpoint and
 * adopted `<UnifiedFilterPanel>` + `<Pagination>`. Hub-side pagination
 * + height-budget + viewport coverage lives in
 * `tests/e2e/library-hub.spec.ts` (Phase C). After Phase D (2026-04-24)
 * the four per-type list pages are gone; the remaining visibility /
 * sort gates run against the hub's URL params.
 *
 * Creation flows for the four repo types live in
 * `tests/e2e/repo-create.spec.ts` (UI Polish Phase 8.3, closing MT-39).
 * The `ExerciseMuscleSelector` compound widget and the workout /
 * program block-tree drag-and-drop are still exercised via the
 * manual MCP spec `.claude/mcp/tests/repo_create.md`.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus`.
 *
 * Dev-stack caveats (same as discover.spec.ts + smoke.spec.ts):
 *   - Per-test `cache:clear` keeps the Laravel auth throttle from
 *     tripping on back-to-back logins.
 *   - `color-contrast` axe rule disabled at the per-page level. The
 *     filter-chip + select styles have long-standing low-contrast
 *     marks; tracked in the Phase 8 audit follow-ups.
 */

// Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
// burst is now 200 (up from 30), so the CORS / net::ERR_FAILED / 503
// ignores that used to paper over dev-burst overflow are removed. The
// only surviving ignores are Next.js 16 dev HMR artifacts that genuinely
// aren't proxied through nginx.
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
    console.warn("[library.spec setup] cache:clear failed:", (err as Error).message);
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
        disableRules: ["color-contrast"],
      });
    },
  };
}

// ── Test — visibility filter on library hub ───────────────────────────────

test("library visibility filter narrows the rows to the selected visibility", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/library?visibility=public");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Library" }),
  ).toBeVisible({ timeout: 10_000 });

  const rows = page.locator(".repo-row");
  await expect(rows.first()).toBeVisible({ timeout: 10_000 });
  const rowCount = await rows.count();
  expect(rowCount).toBeGreaterThan(0);

  // Every visible row's visibility badge text must read "Public". The
  // badge is rendered by `<VisibilityBadge>` and carries the visibility
  // string as its text content.
  const badges = rows.locator(".visibility-badge");
  const badgeTexts = await badges.evaluateAll((els) =>
    els.map((el) => el.textContent?.trim().toLowerCase() ?? ""),
  );
  expect(badgeTexts.length).toBeGreaterThan(0);
  for (const text of badgeTexts) {
    expect(text).toBe("public");
  }

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 4 — sort filter reorders the library rows ────────────────────────

test("library sort filter reorders the rows", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // Default sort is `recently_updated`. Capture the first row under
  // default.
  await page.goto("/library");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect(
    page.locator(".repo-row").first(),
  ).toBeVisible({ timeout: 10_000 });
  const firstRowDefault = await firstRowName(page);

  // Switch to `sort=alphabetical` — radically different from
  // `recently_updated` given the seeded rows span many months of
  // update timestamps.
  await page.goto("/library?sort=alphabetical");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect(
    page.locator(".repo-row").first(),
  ).toBeVisible({ timeout: 10_000 });
  const firstRowAlphabetical = await firstRowName(page);

  expect(
    firstRowAlphabetical,
    "Expected the sort toggle (recently_updated → alphabetical) to change the first row name",
  ).not.toBe(firstRowDefault);

  await w.assertAndScan();
  await apiLogout(page);
});

async function firstRowName(page: Page): Promise<string> {
  const locator = page
    .locator(".repo-row .repo-row-name")
    .first();
  await expect(locator).toBeVisible({ timeout: 10_000 });
  return (await locator.textContent())?.trim() ?? "";
}
