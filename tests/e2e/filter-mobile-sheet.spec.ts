import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 55.2 regression test — MT-141 (mobile filter underflow).
 *
 * Phase 55 converts the unified filter panel into a portal-based full-
 * screen sheet at ≤ 640 px (the previous open-`<details>` block was 787
 * px tall on a 812 px viewport, pushing the result list ~700 px down
 * the page). At > 640 px the panel still renders inline as a `<details>`
 * disclosure.
 *
 * This spec exercises both viewports against `/discover`:
 *   - 1440 desktop: panel renders inline, no `role="dialog"` mounts.
 *   - 375 phone: button-only trigger; tap opens a `role="dialog"` sheet
 *                with sticky header + scrollable body + sticky footer.
 *
 * Single-test layout (one login → both viewport assertions) so the dev
 * nginx 5r/m + burst=3 auth zone doesn't trip on back-to-back logins.
 */

test("Phase 55.2 — phone full-screen sheet + desktop inline panel (MT-141)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // -- Desktop branch (1440 × 900) -----------------------------------------
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/discover");

  // The inline `<details>` panel renders. No mobile trigger button. No
  // `role="dialog"` is mounted on first paint.
  const inlineDetails = page.locator("details.unified-filter-panel");
  await expect(inlineDetails).toBeVisible();
  const wrap = page.locator("aside.unified-filter-panel-wrap");
  await expect(wrap).toHaveCount(1);
  expect(await wrap.getAttribute("data-mobile")).toBeNull();
  expect(
    await page.locator(".unified-filter-summary--mobile-trigger").count(),
  ).toBe(0);
  expect(await page.locator('[role="dialog"]').count()).toBe(0);

  // The exercise sub-section sits at the bottom of the inline body
  // (Phase 55.1 — MT-140). The body's last child carries the
  // `data-group="exercise"` attribute.
  const lastChildGroup = await page.evaluate(() => {
    const body = document.querySelector(".unified-filter-body");
    if (!body) return null;
    const last = body.children[body.children.length - 1] as HTMLElement | null;
    return last ? last.getAttribute("data-group") : null;
  });
  expect(lastChildGroup).toBe("exercise");

  // -- Phone branch (375 × 812) --------------------------------------------
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/discover");

  // The inline `<details>` is gone. Only the trigger button is rendered
  // inline; tapping it opens the portal sheet.
  await expect(page.locator("details.unified-filter-panel")).toHaveCount(0);
  const wrapMobile = page.locator("aside.unified-filter-panel-wrap");
  await expect(wrapMobile).toBeVisible();
  expect(await wrapMobile.getAttribute("data-mobile")).toBe("true");

  const trigger = page.locator(".unified-filter-summary--mobile-trigger");
  await expect(trigger).toBeVisible();
  expect(await trigger.getAttribute("aria-haspopup")).toBe("dialog");
  expect(await trigger.getAttribute("aria-expanded")).toBe("false");

  // Sheet not mounted before tap.
  expect(await page.locator('[role="dialog"]').count()).toBe(0);

  await trigger.click();

  // Sheet mounted with role=dialog + aria-modal=true.
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  expect(await dialog.getAttribute("aria-modal")).toBe("true");
  expect(await trigger.getAttribute("aria-expanded")).toBe("true");

  // Body scroll locked while sheet is open (the standard mobile-filter
  // sheet pattern; matches `ConfirmDialog`'s lock).
  expect(
    await page.evaluate(() => document.body.style.overflow),
  ).toBe("hidden");

  // Sticky header + sticky footer shape.
  const headerPos = await page
    .locator(".unified-filter-sheet-header")
    .evaluate((el) => getComputedStyle(el).position);
  expect(headerPos).toBe("sticky");
  const footerPos = await page
    .locator(".unified-filter-sheet-footer")
    .evaluate((el) => getComputedStyle(el).position);
  expect(footerPos).toBe("sticky");

  // Apply filters button closes the sheet.
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.body.style.overflow),
  ).toBe("");
  expect(await trigger.getAttribute("aria-expanded")).toBe("false");

  // Re-open + close button (X) closes too.
  await trigger.click();
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await page.getByRole("button", { name: "Close filters" }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
});
