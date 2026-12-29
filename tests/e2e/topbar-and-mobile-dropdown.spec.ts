import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 64.Z regression — topbar bottom-line + mobile new-repo
 * dropdown (MT-183 + MT-184).
 *
 * Before Phase 64:
 *   - `.app-topbar` was a single 1200 px-capped centred div with the
 *     bottom border on it directly. At 1440 px viewport that left ~89 px
 *     of empty space on the left of the topbar (between sidebar end and
 *     topbar start) and ~93 px on the right (topbar end to viewport
 *     end). The bottom-line did not reach the sidebar or the viewport.
 *   - `<CreateRepoMenu>` `<Popover.Content>` rendered with `align="end"`
 *     and `min-width: 280px`. At 375 px viewport the trigger spans
 *     full-width (page-header-actions stacks at ≤640 px), but the menu
 *     stayed right-anchored at max-content width — leaving a ~33 px gap
 *     on the left of the menu vs. the trigger.
 *
 * Phase 64 fix:
 *   - Wrap `.app-topbar` content in a new `.app-topbar-inner`. The outer
 *     `.app-topbar` is full-width sticky and owns the bottom border;
 *     the inner stays capped at `--app-page-max-width`. The line spans
 *     `.app-shell-main` end-to-end (sidebar's right edge → viewport's
 *     right edge).
 *   - At ≤640 px, `.create-repo-menu { width: var(--radix-popover-trigger-width); min-width: 0; max-width: none }`
 *     so the menu matches the trigger 1:1. `align="end"` is preserved so
 *     when width === trigger-width and the right edge is anchored, the
 *     left edges line up too.
 *
 * Two invariants pinned per MT:
 *   - MT-183 — at 1440 px, the topbar bottom-border element's bounding
 *     rect spans from `.app-shell-main`'s left edge to its right edge
 *     (within 1 px tolerance).
 *   - MT-184 — at 375 px, the dropdown's bounding rect matches the
 *     trigger's bounding rect (x and width within 1 px tolerance).
 */

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const MOBILE_VIEWPORT = { width: 375, height: 812 };

test.describe("UI Polish Phase 64 — topbar + mobile dropdown", () => {
  test("(MT-183) topbar bottom-line spans .app-shell-main end-to-end at 1440 px", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await apiLoginAsQaUser(page);

    await page.goto("/library", { waitUntil: "domcontentloaded" });

    const topbar = page.locator(".app-topbar");
    await expect(topbar).toBeVisible({ timeout: 10_000 });
    const main = page.locator(".app-shell-main");
    await expect(main).toBeVisible();

    const topbarBox = await topbar.boundingBox();
    const mainBox = await main.boundingBox();
    expect(topbarBox, "topbar must have a layout box").not.toBeNull();
    expect(mainBox, "shell main must have a layout box").not.toBeNull();

    // Topbar's bounding rect must span the shell-main column 1:1 — that
    // is the fix for MT-183 (bottom-line full-width). Pre-fix state had
    // `topbarBox.x` ≈ 147 and `topbarBox.x + topbarBox.width` ≈ 1347 on
    // a 1440 viewport, leaving ~89 px / ~93 px gaps each side.
    expect(
      Math.abs(topbarBox!.x - mainBox!.x),
      `topbar.x (${topbarBox!.x}) must align with shell-main.x (${mainBox!.x}) within 1 px`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        topbarBox!.x + topbarBox!.width - (mainBox!.x + mainBox!.width),
      ),
      `topbar.right (${topbarBox!.x + topbarBox!.width}) must align with shell-main.right (${mainBox!.x + mainBox!.width}) within 1 px`,
    ).toBeLessThanOrEqual(1);

    // Defence-in-depth — the bottom border lives on the outer
    // `.app-topbar` (CSS rule asserted by the bounding-box check above).
    // Read the computed style to make sure the rule didn't drift back to
    // `.app-topbar-inner` (which would shrink the line again).
    const borderBottom = await topbar.evaluate(
      (el) => window.getComputedStyle(el).borderBottomWidth,
    );
    expect(
      borderBottom,
      "outer .app-topbar must own the 1 px bottom border",
    ).not.toBe("0px");

    await apiLogout(page);
  });

  test("(MT-184) mobile new-repo dropdown matches trigger 1:1 at 375 px", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    await apiLoginAsQaUser(page);

    await page.goto("/library", { waitUntil: "domcontentloaded" });

    const trigger = page.locator(".create-repo-trigger");
    await expect(trigger).toBeVisible({ timeout: 10_000 });

    const triggerBox = await trigger.boundingBox();
    expect(triggerBox, "trigger must have a layout box").not.toBeNull();

    await trigger.click();

    // Radix Popover.Content portals to <body>; the menu has class
    // `.create-repo-menu`. Wait for visibility before measuring.
    const menu = page.locator(".create-repo-menu");
    await expect(menu).toBeVisible({ timeout: 5_000 });

    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a layout box once open").not.toBeNull();

    // (1) Width invariant — menu width matches trigger width within
    // 1 px. Pre-fix state had menu.width = 280 (the min-width floor)
    // vs. trigger.width = 341.
    expect(
      Math.abs(menuBox!.width - triggerBox!.width),
      `menu.width (${menuBox!.width}) must match trigger.width (${triggerBox!.width}) within 1 px`,
    ).toBeLessThanOrEqual(1);

    // (2) Left-edge invariant — menu.x matches trigger.x within 1 px.
    // Pre-fix state had menu.x ≈ 45 vs. trigger.x ≈ 12 (33 px gap).
    expect(
      Math.abs(menuBox!.x - triggerBox!.x),
      `menu.x (${menuBox!.x}) must match trigger.x (${triggerBox!.x}) within 1 px`,
    ).toBeLessThanOrEqual(1);

    // (3) Right-edge invariant — `align="end"` preserves right-edge
    // anchoring; combined with (1) + (2) the rectangles align fully.
    expect(
      Math.abs(
        menuBox!.x + menuBox!.width - (triggerBox!.x + triggerBox!.width),
      ),
      `menu.right must match trigger.right within 1 px`,
    ).toBeLessThanOrEqual(1);

    await apiLogout(page);
  });
});
