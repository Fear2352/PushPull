import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 39.2 regression test — MT-118 settings nav scroll
 * affordance. At 375 the Profile/Account/Appearance row currently fits
 * (no overflow), so the chevron stays hidden — the point of the test is
 * that the scrollbar itself is never visible (`scrollbar-width: none`)
 * and the nav nonetheless renders `overflow-x: auto` so narrower
 * viewports can scroll. The second block forces overflow at 320 × 812
 * (below baseline phone) and asserts the chevron surfaces and scrolls
 * the nav when clicked.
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

test("settings nav hides scrollbar + chevron scrolls on overflow (MT-118)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // 1. Baseline phone 375 — scrollbar is never visible.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/settings/profile");
  const nav = page.locator(".settings-nav");
  await expect(nav).toBeVisible();
  const scrollbarWidth = await nav.evaluate(
    (el) => getComputedStyle(el).scrollbarWidth,
  );
  expect(scrollbarWidth).toBe("none");
  const overflowX = await nav.evaluate((el) => getComputedStyle(el).overflowX);
  expect(overflowX).toBe("auto");

  // 2. Force overflow at 320 × 812 — chevron surfaces, click scrolls.
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto("/settings/profile");
  const chevron = page.locator(".settings-nav-chevron");
  await expect(chevron).toHaveAttribute("aria-hidden", "false");

  const scrollBefore = await nav.evaluate((el) => el.scrollLeft);
  expect(scrollBefore).toBe(0);
  await chevron.click();
  // Smooth-scroll: wait a beat then measure.
  await page.waitForTimeout(350);
  const scrollAfter = await nav.evaluate((el) => el.scrollLeft);
  expect(scrollAfter).toBeGreaterThan(0);

  // After scrolling to the end, chevron flips to hidden.
  await expect(chevron).toHaveAttribute("aria-hidden", "true");
});
