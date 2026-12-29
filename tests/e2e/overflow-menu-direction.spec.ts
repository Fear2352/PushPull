import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 60.Z regression — OverflowMenu open direction (MT-178).
 *
 * Before Phase 60, `<OverflowMenu>` rendered with `align="end"` on its
 * Radix `<DropdownMenu.Content>`. With the trigger pinned to the
 * left side of the action row, the menu's right edge hugged the
 * trigger's right edge — which on the program/workout/bundle/exercise
 * detail page meant the menu extended *leftward* into the sidebar zone
 * (sidebar ends at ~248 px on desktop; trigger sits at ~280 px so a
 * 200 px-wide menu lands at x=120, half-buried under the sidebar).
 *
 * Phase 60 fix: switch `align` to `start` so the menu's left edge
 * aligns with the trigger's left edge (menu extends *rightward* into
 * the empty action-row space). Pair with `avoidCollisions={false}` so
 * the menu doesn't auto-flip on scroll, and `<Root modal={false}>` so
 * Radix's modal-mode body-scroll lock doesn't trigger the 1-px
 * main-content shift the user reported.
 *
 * Two invariants pinned here:
 *   1. menu.x ≥ trigger.x — the menu opens rightward (or aligned),
 *      never leftward. Anchors the `align="start"` choice.
 *   2. main.x doesn't shift between menu-closed and menu-open. Anchors
 *      the `modal={false}` choice (the only thing that drops the body-
 *      overflow lock + the scrollbar-removal shift).
 */

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };

test.describe("UI Polish Phase 60 — OverflowMenu open direction (MT-178)", () => {
  test("opens rightward of trigger, no main-content shift", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await apiLoginAsQaUser(page);

    await page.goto("/users/qa-user/programs/seeder-program-049", {
      waitUntil: "domcontentloaded",
    });

    const trigger = page.locator(".overflow-menu-trigger").first();
    await expect(trigger).toBeVisible({ timeout: 10_000 });

    // Capture pre-open layout so we can pin the no-shift invariant.
    const main = page.locator("main");
    const mainBoxBefore = await main.boundingBox();
    expect(mainBoxBefore, "main must have a layout box pre-open").not.toBeNull();

    const triggerBox = await trigger.boundingBox();
    expect(triggerBox, "trigger must have a layout box").not.toBeNull();

    await trigger.click();

    // Menu portals to <body>, query off page. Wait for the visible
    // listbox before measuring so the bounding-box read isn't racing
    // the popover mount.
    const menu = page.locator(".overflow-menu-content");
    await expect(menu).toBeVisible({ timeout: 5_000 });

    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a layout box once open").not.toBeNull();

    // (1) Direction invariant — menu opens right of (or aligned with)
    // trigger. The pre-fix state had menu.x ≪ trigger.x.
    expect(
      menuBox!.x,
      `menu.x (${menuBox!.x}) must be ≥ trigger.x (${triggerBox!.x}) — menu must open rightward, not leftward`,
    ).toBeGreaterThanOrEqual(triggerBox!.x);

    // (2) No-shift invariant — main content's left edge must be the
    // same with the menu closed and open. The pre-fix state shifted
    // main by 1 px because Radix's modal mode locks body scroll +
    // adds scrollbar-gutter compensation.
    const mainBoxAfter = await main.boundingBox();
    expect(mainBoxAfter, "main must have a layout box post-open").not.toBeNull();
    expect(
      mainBoxAfter!.x,
      `main.x must not shift when menu opens (was ${mainBoxBefore!.x}, now ${mainBoxAfter!.x})`,
    ).toBe(mainBoxBefore!.x);

    // (3) Body-scroll lock invariant — the canonical Phase 48 / MT-157
    // pattern keeps body overflow at `visible` so the sticky topbar +
    // sidebar don't reflow. `modal={false}` on the Root is the only
    // thing that prevents Radix's RemoveScroll wrap from kicking in.
    const bodyOverflow = await page.evaluate(
      () => window.getComputedStyle(document.body).overflow,
    );
    expect(
      bodyOverflow,
      "body overflow must stay `visible` while menu is open",
    ).toBe("visible");

    await apiLogout(page);
  });
});
