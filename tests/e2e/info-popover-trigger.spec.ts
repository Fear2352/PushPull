import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 25.1 regression test — MT-78 info-button double-ring.
 *
 * Phase 21 shipped `<InfoPopover />` with both a `border: 1px solid ...`
 * + `border-radius: 9999px` ring AND a Lucide `<Info>` SVG that already
 * carries its own circle outline. The two concentric circles read as a
 * visual regression ("double ring").
 *
 * Phase 25.1's fix drops the idle border + border-radius; the inner
 * SVG circle is the only visible ring. The focus-visible outline still
 * renders for keyboard users — we verify both invariants here in a
 * single test block so we only log in once (progressive:auth
 * throttle).
 */

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // Cache clear is a best-effort reset; continue if the container
    // name drifts — the progressive throttle will fall through to the
    // normal throttle window.
  }
});

test("info-popover-trigger — idle has no border, focus-visible keeps outline (MT-78)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.goto("/schedule");

  const trigger = page.locator(".info-popover-trigger").first();
  await expect(trigger).toBeVisible();

  // Idle: every border side zero. The Lucide <Info> SVG's own circle
  // is the sole visible ring.
  const idleStyles = await trigger.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      borderTopWidth: cs.borderTopWidth,
      borderRightWidth: cs.borderRightWidth,
      borderBottomWidth: cs.borderBottomWidth,
      borderLeftWidth: cs.borderLeftWidth,
    };
  });
  expect(idleStyles.borderTopWidth).toBe("0px");
  expect(idleStyles.borderRightWidth).toBe("0px");
  expect(idleStyles.borderBottomWidth).toBe("0px");
  expect(idleStyles.borderLeftWidth).toBe("0px");

  // Focus-visible: the accent outline must still render for keyboard
  // a11y. Drive focus via keyboard Tab so `:focus-visible` activates
  // (programmatic `.focus()` doesn't always match in Chromium).
  await page.keyboard.press("Tab");
  // Several elements may lie on the tab order ahead of the info
  // trigger; push focus until it lands on `.info-popover-trigger`.
  for (let i = 0; i < 15; i++) {
    const focused = await page.evaluate(() =>
      document.activeElement?.classList.contains("info-popover-trigger"),
    );
    if (focused) break;
    await page.keyboard.press("Tab");
  }

  const outlineStyle = await trigger.evaluate(
    (el) => getComputedStyle(el).outlineStyle,
  );
  expect(outlineStyle).toBe("solid");
});
