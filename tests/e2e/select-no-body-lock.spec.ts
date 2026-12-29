import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 33.1 regression test — MT-97 select open-jump.
 *
 * Radix `react-select` hard-codes a `RemoveScroll` wrapper that sets
 * `body { overflow: hidden !important }` when the listbox opens (there
 * is no `modal` prop on Select to disable this — unlike Dialog). That
 * alone is fine, but when the root scrollbar disappears with the
 * overflow change, `documentElement.clientWidth` grows by the
 * scrollbar width (~10 px) and the whole page appears to jump right.
 *
 * The fix (`html { overflow-y: scroll }` in `globals.css`) pins the
 * root scrollbar so the viewport width stays constant regardless of
 * body-overflow changes. This spec guards that invariant: opening any
 * Select on /stats must not change `clientWidth`.
 *
 * We deliberately do NOT assert on `body.style.overflow` — Radix still
 * sets it internally, and changing that is out of scope for MT-97.
 * The user-visible bug was the jump, and the jump is what we pin.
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

test("select does not shift document width when opening (MT-97)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/stats");

  const trigger = page.locator(".ui-select-trigger").first();
  await expect(trigger).toBeVisible();

  const widthBefore = await page.evaluate(
    () => document.documentElement.clientWidth,
  );
  await trigger.click();
  await expect(page.locator(".ui-select-content")).toBeVisible();
  const widthAfter = await page.evaluate(
    () => document.documentElement.clientWidth,
  );

  // `html { overflow-y: scroll }` keeps the root scrollbar rendered
  // whether or not Radix hides body overflow, so clientWidth is a
  // constant across open/close.
  expect(widthAfter).toBe(widthBefore);
});
