import { test, expect, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Cross-surface `<UnifiedFilterPanel>` regression spec —
 * Library + Filter Rework Phase J close-out (2026-04-25).
 *
 * Phase J's J.1 task — pin the cross-surface invariant that every
 * filter-bearing repo listing renders the same `<UnifiedFilterPanel>`
 * primitive in the same shape (left rail at ≥ 1200 px, stacked
 * collapsible summary below). Surfaces under test:
 *
 *   - `/library`            → `.library-layout`  (Phase C)
 *   - `/starred`            → `.starred-layout`  (Phase F)
 *   - `/users/qa-user`      → `.library-layout`  (Phase G)
 *   - `/discover`           → `.discover-layout` (Phase E)
 *
 * Each surface is exercised at the breakpoint pair that matters for
 * the panel's matchMedia toggle:
 *
 *   - 1440 (≥ 1200) → `<details>` permanently open + summary hidden by
 *     CSS; panel sits inside its surface's two-column grid.
 *   - 375  (≤ 640) → Phase 55.2 — the inline `<details>` is replaced by
 *     a portal-based full-screen sheet. The wrap renders a button-only
 *     trigger (`.unified-filter-summary--mobile-trigger`) and the
 *     `<details>` element is NOT mounted at this breakpoint.
 *
 * J.1's no-h-scroll requirement (`375 / 768 / 1024 / 1200 / 1440`) is
 * enforced via `documentElement.scrollWidth <= innerWidth + 2` (2 px
 * subpixel-rendering tolerance) on each surface at every viewport.
 *
 * Per-surface migration invariants (slot mounts, URL sync, etc.) are
 * already pinned in the per-phase migration specs — this spec is the
 * shared-shape umbrella, not a duplicate.
 *
 * Single test block — keeps the dev nginx auth-zone (5r/m, burst 3)
 * comfortable across 4 surfaces. The api-zone (burst 200) absorbs the
 * navigations + lookup fetches.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

type Surface = {
  key: string;
  path: string;
  layoutClass: string;
  heading: RegExp;
};

const SURFACES: readonly Surface[] = [
  { key: "library", path: "/library", layoutClass: "library-layout", heading: /^Library$/ },
  { key: "starred", path: "/starred", layoutClass: "starred-layout", heading: /^Starred$/ },
  {
    key: "userProfile",
    path: "/users/qa-user",
    layoutClass: "library-layout",
    heading: /^@qa-user$/,
  },
  {
    key: "discover",
    path: "/discover",
    layoutClass: "discover-layout",
    heading: /^Discover$/,
  },
] as const;

const NO_H_SCROLL_VIEWPORTS = [375, 768, 1024, 1200, 1440] as const;

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch (err) {
    console.warn(
      "[library-filter-panel.spec setup] cache:clear failed:",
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

async function assertNoHorizontalScroll(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: scrollWidth ${overflow.scrollWidth} should be <= innerWidth ${overflow.innerWidth} + 2`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 2);
}

test("UnifiedFilterPanel renders consistently across /library, /starred, /users/:u, /discover at 375-1440", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);

  for (const surface of SURFACES) {
    // --- Desktop (1440): rail + grid + body open + summary hidden ---
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(surface.path);

    await expect(
      page.getByRole("heading", { level: 1, name: surface.heading }),
      `${surface.key}: ${surface.path} should render its h1`,
    ).toBeVisible({ timeout: 10_000 });

    const layout = page.locator(`.${surface.layoutClass}`);
    await expect(
      layout,
      `${surface.key}: ${surface.layoutClass} grid should mount at 1440`,
    ).toBeVisible();

    const panel = page.locator(".unified-filter-panel").first();
    await expect(
      panel,
      `${surface.key}: <UnifiedFilterPanel> should render at 1440`,
    ).toBeVisible();

    // At ≥ 1200 px the matchMedia effect forces details.open = true and
    // CSS hides the summary. Both invariants must hold.
    expect(
      await panel.evaluate((el) => (el as HTMLDetailsElement).open),
      `${surface.key} @ 1440: details.open should be true`,
    ).toBe(true);

    const summary = panel.locator("summary.unified-filter-summary");
    await expect(
      summary,
      `${surface.key} @ 1440: summary should be CSS-hidden`,
    ).toBeHidden();

    // --- Mobile (375): trigger button visible + sheet not yet mounted -
    // Phase 55.2 — the inline `<details>` is replaced by a button-only
    // trigger at ≤ 640 px. Resize without re-navigating to keep dev
    // api-zone usage low; reload to let the matchMedia effect re-sync.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(surface.path);

    const mWrap = page.locator("aside.unified-filter-panel-wrap");
    await expect(mWrap).toBeVisible();
    expect(
      await mWrap.getAttribute("data-mobile"),
      `${surface.key} @ 375: wrap should carry data-mobile="true"`,
    ).toBe("true");
    await expect(
      page.locator(".unified-filter-summary--mobile-trigger"),
      `${surface.key} @ 375: mobile trigger button should mount`,
    ).toBeVisible();
    await expect(
      page.locator("details.unified-filter-panel"),
      `${surface.key} @ 375: <details> panel should NOT mount under the sheet breakpoint`,
    ).toHaveCount(0);
    expect(
      await page.locator('[role="dialog"]').count(),
      `${surface.key} @ 375: sheet dialog must not be mounted before tap`,
    ).toBe(0);

    // --- No horizontal scroll across the full breakpoint range ------
    // Resize the existing 375 page through every viewport without a
    // re-`goto` per width — keeps the dev api-zone budget tight.
    for (const width of NO_H_SCROLL_VIEWPORTS) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await assertNoHorizontalScroll(
        page,
        `${surface.key} @ ${width}`,
      );
    }
  }

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});
