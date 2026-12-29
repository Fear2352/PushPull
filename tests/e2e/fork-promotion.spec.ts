import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 51 regression — closes MT-164 (no UI affordance to
 * promote a hidden asset back to library).
 *
 * Round-trip flow:
 *   1. Detail-page overflow → "Hide from library" flips an asset's
 *      `is_library: true → false`. Asset disappears from default
 *      `/library` listing, appears under `?is_library=hidden`.
 *   2. Library hidden-tab row → "Show in library" flips it back
 *      (`is_library: false → true`). Asset reappears in default listing.
 *
 * Uses qa-user's seeded `seeder-leg-extension-274` exercise as the
 * test fixture — round-tripping is_library doesn't permanently change
 * any state since the test ends in the original `is_library: true`
 * position.
 *
 * Requires `make dev-up` + `make seed-large-corpus`.
 */

const ASSET_DETAIL = "/users/qa-user/exercises/seeder-leg-extension-274";

test("Phase 51: hide-then-show round trip via detail overflow + hidden-tab row action", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // ── Step 1: hide via detail-page overflow ────────────────────────
  await page.goto(ASSET_DETAIL, { waitUntil: "domcontentloaded" });
  await page.locator(".repo-detail-action-row-secondary").first().waitFor();

  await page.locator(".overflow-menu-trigger").first().click();
  const hideItem = page
    .locator('.overflow-menu-content [role="menuitem"]', {
      hasText: "Hide from library",
    })
    .first();
  await expect(hideItem, "Hide from library item present").toBeVisible();
  await hideItem.click();

  // Toast confirms; metadata-PATCH returns 200; React Query invalidates
  // both library and per-asset detail keys. Wait for the success toast
  // text rather than a fixed timeout.
  await expect(
    page.getByText("Asset hidden from library"),
    "hide success toast",
  ).toBeVisible();

  // ── Step 2: hidden-tab shows the asset ───────────────────────────
  await page.goto("/library?is_library=hidden&types=exercise", {
    waitUntil: "domcontentloaded",
  });
  // Wait for either the row or the empty state to render.
  await page
    .locator(".repo-row-list, .empty-state-title, .library-loading")
    .first()
    .waitFor();

  const hiddenRow = page
    .locator(".repo-row")
    .filter({ hasText: "Seeder: Leg Extension #274" })
    .first();
  await expect(hiddenRow, "hidden row visible in hidden tab").toBeVisible();

  // ── Step 3: promote back via "Show in library" quick action ──────
  const showButton = hiddenRow.getByTestId("library-row-show");
  await expect(showButton, "Show in library button on hidden row").toBeVisible();
  await showButton.click();

  await expect(
    page.getByText("Asset added to your library"),
    "show success toast",
  ).toBeVisible();

  // After a short delay the row should disappear from the hidden tab
  // (React Query refetched the listing — invalidation prefix matches).
  await expect(hiddenRow, "hidden row gone after promote").toHaveCount(0, {
    timeout: 5000,
  });

  // ── Step 4: confirm asset is back in default library listing ─────
  await page.goto("/library?is_library=library&types=exercise", {
    waitUntil: "domcontentloaded",
  });
  await page.locator(".repo-row-list, .empty-state-title").first().waitFor();
  const restoredRow = page
    .locator(".repo-row")
    .filter({ hasText: "Seeder: Leg Extension #274" })
    .first();
  await expect(restoredRow, "asset restored to library").toBeVisible();
});
