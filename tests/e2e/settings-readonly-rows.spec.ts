import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 42 regression test — MT-116 settings readonly rows.
 *
 * Pre-Phase-42 `.settings-readonly-value` rendered as a filled input box
 * (bg + border + border-radius + min-height 40). Phase 42 strips the
 * form-input chrome so username + email read as "label + value" rows.
 * This test locks the strip — any future rule that re-introduces a
 * background or border on `.settings-readonly-value` fails the spec.
 */

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // best-effort
  }
});

test("settings readonly values render without input chrome (MT-116)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/profile");

  const values = page.locator(".settings-readonly-value");
  await expect(values.first()).toBeVisible();
  const count = await values.count();
  expect(count).toBeGreaterThanOrEqual(2); // username + email

  for (let i = 0; i < count; i++) {
    const styles = await values.nth(i).evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        backgroundColor: cs.backgroundColor,
        borderTopWidth: cs.borderTopWidth,
        borderRightWidth: cs.borderRightWidth,
        borderBottomWidth: cs.borderBottomWidth,
        borderLeftWidth: cs.borderLeftWidth,
        borderRadius: cs.borderRadius,
        padding: cs.padding,
        minHeight: cs.minHeight,
      };
    });
    // Transparent background — no separate surface.
    expect(styles.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // No border on any side.
    expect(styles.borderTopWidth).toBe("0px");
    expect(styles.borderRightWidth).toBe("0px");
    expect(styles.borderBottomWidth).toBe("0px");
    expect(styles.borderLeftWidth).toBe("0px");
    // No border radius.
    expect(styles.borderRadius).toBe("0px");
    // No padding.
    expect(styles.padding).toBe("0px");
    // No min-height — falls back to computed auto.
    expect(styles.minHeight).toBe("auto");
  }

  // Verified badge is preserved — intentional pill, not part of the
  // strip.
  const verifiedBadge = page.locator(".settings-email-status--verified");
  await expect(verifiedBadge).toBeVisible();
  const badgeBg = await verifiedBadge.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  expect(badgeBg).not.toBe("rgba(0, 0, 0, 0)");
});
