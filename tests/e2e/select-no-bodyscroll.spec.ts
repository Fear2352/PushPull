import { execSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 48 regression test — MT-157 (stats dropdown freezes site)
 * + MT-158 (bundle picker dropdown style drift).
 *
 * Phase 48 rebuilt the canonical `<Select>` wrapper on Radix Popover
 * (`modal={false}`) so opening the listbox no longer wraps `Content` in
 * `react-remove-scroll`. Body's `overflow` stays `visible` and the sticky
 * `.app-topbar` + `.app-sidebar` no longer fly off-screen.
 *
 * Pre-fix evidence (captured during Phase 48 scout):
 *   - `/stats`, scrolled 500 px, click "Sort: Volume" combobox →
 *     `body{overflow:hidden}`, `topbar.y = -499.86`.
 *
 * Post-fix expectation pinned by this spec:
 *   - Same interaction → `body.style.overflow` unchanged from baseline,
 *     `topbar.rect.top >= 0`, `sidebar.rect.left >= 0`.
 *
 * Single-test layout (one login → many checkpoints) so the dev nginx
 * 5r/m + burst=3 auth zone doesn't trip on back-to-back logins.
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

async function readShellGeometry(page: Page): Promise<{
  bodyOverflow: string;
  topbarTop: number;
  sidebarLeft: number;
  listboxOpen: boolean;
}> {
  return await page.evaluate(() => {
    const body = getComputedStyle(document.body).overflow;
    const tb = document.querySelector(".app-topbar")?.getBoundingClientRect();
    const sb = document.querySelector(".app-sidebar")?.getBoundingClientRect();
    return {
      bodyOverflow: body,
      topbarTop: tb?.top ?? Number.NaN,
      sidebarLeft: sb?.left ?? Number.NaN,
      listboxOpen: !!document.querySelector('[role="listbox"]'),
    };
  });
}

test("Phase 48 — `<Select>` open does not body-lock or shove the shell off-screen (MT-157, MT-158)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // /stats (MT-157) — primary repro.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/stats");
  await page.locator('[aria-label="Sort atomic muscles"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 500));

  const baseline = await readShellGeometry(page);
  expect(baseline.bodyOverflow).toBe("visible");
  expect(baseline.topbarTop).toBeGreaterThanOrEqual(-1);
  expect(baseline.listboxOpen).toBe(false);

  await page.locator('[aria-label="Sort atomic muscles"]').click();
  // The listbox renders inside Radix Popover's portal.
  await page.locator('[role="listbox"]').waitFor();

  const opened = await readShellGeometry(page);
  expect(opened.listboxOpen).toBe(true);
  expect(
    opened.bodyOverflow,
    "body.overflow must NOT flip to hidden when the dropdown opens",
  ).toBe("visible");
  expect(
    opened.topbarTop,
    "topbar must remain at the top of the viewport",
  ).toBeGreaterThanOrEqual(-1);
  expect(
    opened.sidebarLeft,
    "sidebar must remain on-screen",
  ).toBeGreaterThanOrEqual(-1);

  // Click an option — listbox closes, value commits, shell still intact.
  await page.locator('[role="option"]', { hasText: "Sort: Alphabetical" }).click();
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  const closed = await readShellGeometry(page);
  expect(closed.bodyOverflow).toBe("visible");
  expect(closed.topbarTop).toBeGreaterThanOrEqual(-1);

  // Bundle picker (MT-158) — also driven by `<UnifiedFilterPanel>` since
  // Phase 48.2 swapped its native `<select>`s. The trigger should now be a
  // `role="combobox"` button matching the `/stats` pattern.
  await page.goto(
    "/users/qa-user/bundles/seeder-bundle-050/commits/new?parent=50",
  );
  await page.locator('[aria-label="Sort"]').first().waitFor();
  const sortTrigger = page.locator('[aria-label="Sort"]').first();
  await expect(
    sortTrigger,
    "bundle picker Sort must use the Popover-based <Select> (button + role=combobox)",
  ).toHaveAttribute("role", "combobox");
});
