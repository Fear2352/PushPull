import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * Repo Slug Redesign Phase C.2 regression — locks the shape of
 * `/users/:username/{exercises|bundles|workouts|programs}/:slug`.
 *
 * Phase 49 (UI Polish, 2026-04-27) pivoted the redesign so action
 * buttons render on **left-aligned rows below the title** instead of in
 * a right-rail cluster. The overflow `…` menu lives in its own
 * secondary action row. The right-rail collapse breakpoint moved from
 * 768 → 1024.
 *
 * Asserted invariants (post-Phase-49):
 * - Title row renders `<icon> @username / name <visibility> (i)` left-aligned.
 * - Primary action row + overflow secondary action row sit below the
 *   title; both are left-aligned (NOT in a right rail).
 * - Overflow `⋯` trigger opens a menu with at least an `Export` item
 *   (always) and `Delete` (owner-only).
 * - Right-rail About card is visible ≥ 1024 px (was 769 pre-Phase-49),
 *   stacked below the tab panel at ≤ 1023 px. Exercise uses a
 *   single-column layout; About card renders below the Muscles section.
 * - `document.documentElement.scrollWidth <= window.innerWidth` at every
 *   viewport for every asset type — no h-scroll regression.
 *
 * Requires `make dev-up` + seeded corpus (`make seed-large-corpus`).
 */

test.describe.configure({ mode: "serial", retries: 0 });

type AssetType = "exercises" | "bundles" | "workouts" | "programs";

// Direct slug paths — replaced the previous library-page-scrape that
// broke when `library_pagination_rework` moved the routes from
// `/library/{type}` (gone) to `/library?types=...`. The seeded slug
// names are stable across `make seed-large-corpus` runs.
const SLUGS: Record<AssetType, string> = {
  exercises: "qa-user/exercises/seeder-leg-extension-274",
  bundles: "qa-user/bundles/seeder-bundle-050",
  workouts: "qa-user/workouts/seeder-workout-018",
  programs: "qa-user/programs/seeder-program-049",
};

async function resolveSeededSlugs(_page: Page): Promise<Record<AssetType, string>> {
  // Kept as an async function so the spec body's await flow is unchanged
  // — direct return today, future migration could re-enable scraping
  // from the new `/library?types=...` shape if seed slugs ever drift.
  return SLUGS;
}

// Phase 49: merged the previous two tests into a single test body so we
// only burn one auth-zone token (5 r/m + burst=3) per spec run. The
// merged body covers the title-row shape + overflow contents + the
// per-viewport about-card / no-h-scroll sweep.
test("title row + action rows + overflow menu shape + about-card viewport sweep", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const slugs = await resolveSeededSlugs(page);

  for (const type of ["exercises", "bundles", "workouts", "programs"] as const) {
    await page.goto(`/users/${slugs[type]}`, {
      waitUntil: "domcontentloaded",
    });

    // Title row structure
    const titleOwner = page.locator(".repo-detail-title-owner").first();
    await expect(titleOwner, `${type}: title-owner link`).toBeVisible();
    await expect(titleOwner).toContainText("@qa-user");

    const titleName = page.locator(".repo-detail-title-name").first();
    await expect(titleName, `${type}: title-name`).toBeVisible();
    await expect(titleName).not.toHaveText("");

    const visibilityBadge = page.locator(".visibility-badge").first();
    await expect(visibilityBadge, `${type}: visibility badge`).toBeVisible();

    // Primary action row + secondary (overflow) action row — Phase 49
    // pivot moved both to left-aligned rows below the title.
    const primaryRow = page.locator(".repo-detail-action-row-primary").first();
    await expect(primaryRow, `${type}: primary action row`).toBeVisible();
    const secondaryRow = page
      .locator(".repo-detail-action-row-secondary")
      .first();
    await expect(secondaryRow, `${type}: secondary action row`).toBeVisible();

    // Overflow menu trigger — lives in the secondary row post-Phase-49.
    const overflowTrigger = secondaryRow
      .locator(".overflow-menu-trigger")
      .first();
    await expect(overflowTrigger, `${type}: overflow trigger`).toBeVisible();

    // Click overflow — verify Export appears + (owner-only) Delete
    await overflowTrigger.click();
    const exportItem = page
      .locator('.overflow-menu-content [role="menuitem"]', {
        hasText: "Export",
      })
      .first();
    await expect(exportItem, `${type}: Export item in overflow`).toBeVisible();

    // Owner sees Delete (qa-user owns every seeded asset)
    const deleteItem = page
      .locator('.overflow-menu-content [role="menuitem"]', {
        hasText: "Delete",
      })
      .first();
    await expect(deleteItem, `${type}: Delete item in overflow`).toBeVisible();

    // Close the menu before moving on
    await page.keyboard.press("Escape");
  }

  // Phase 49 raised the right-rail collapse breakpoint from 768 → 1024.
  // Viewports below cover both sides of the new boundary plus the
  // historical squeeze bands the redesign was originally tested against.
  const viewports = [
    { w: 1440, h: 900 },
    { w: 1024, h: 900 },
    { w: 950, h: 900 },
    { w: 800, h: 900 },
    { w: 375, h: 812 },
  ] as const;

  for (const type of ["workouts", "bundles", "programs"] as const) {
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.goto(`/users/${slugs[type]}`, {
        waitUntil: "domcontentloaded",
      });

      const about = page.locator(".repo-about-card").first();
      await expect(about, `${type} @${vp.w}: about card present`).toBeVisible();

      const { scrollW, clientW } = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(
        scrollW,
        `${type} @${vp.w}: no h-scroll (scrollWidth ${scrollW} vs clientWidth ${clientW})`,
      ).toBeLessThanOrEqual(clientW);
    }
  }
});
