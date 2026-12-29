import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * Phase 54 regression — `.dialog-actions` horizontal padding (MT-160) +
 * activate-program dialog widening + stacked layout (MT-146).
 *
 * Pre-Phase-54:
 *   - `.dialog-actions` had `padding: 8px 0px 0px` (no horizontal). The
 *     workout-picker dialog Cancel button sat 1.1 px from the dialog's
 *     right edge — flush.
 *   - `.activate-program-dialog` was `max-width: 560 px` and the inner
 *     `.unified-filter-picker-shell` flipped to a 320 + 1fr 2-col grid
 *     at viewports ≥ 1024 px, so the 560 px dialog had a cramped 2-col
 *     filter rail + results row at desktop.
 *
 * Post-Phase-54:
 *   - `.dialog-actions` has `padding: 8px 24px 0` so the Cancel button
 *     sits ≥ 16 px from the dialog right edge.
 *   - `.activate-program-dialog` is `max-width: 840 px` and forces the
 *     inner picker shell to single-column regardless of viewport.
 */

test.describe("Phase 54 — dialog polish", () => {
  test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

test("workout-picker dialog Cancel button has ≥ 16 px right-edge gap", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);
  await page.goto("/library/programs/new");

  await page.getByRole("button", { name: /add day/i }).first().click();
  await page.getByRole("button", { name: /add workout/i }).first().click();

  const panel = page.locator(".program-picker-dialog");
  await expect(panel).toBeVisible({ timeout: 10_000 });

  const cancel = panel.locator(".dialog-actions button", {
    hasText: /^cancel$/i,
  });
  await expect(cancel).toBeVisible();

  const measurements = await page.evaluate(() => {
    const p = document.querySelector(".program-picker-dialog");
    const c = p?.querySelector(".dialog-actions button");
    if (!p || !c) return { ok: false };
    const pr = p.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    return {
      ok: true,
      panelRight: pr.right,
      cancelRight: cr.right,
      gap: pr.right - cr.right,
    };
  });

  expect(measurements.ok).toBe(true);
  expect(
    measurements.gap,
    `Cancel button should sit ≥ 16 px from dialog right edge, got ${measurements.gap?.toFixed(2)} px`,
  ).toBeGreaterThanOrEqual(16);
});

test("activate-program dialog is ≥ 800 px wide and stacks single-column at 1440", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);
  await page.goto("/active-programs");

  await page.getByRole("button", { name: /^activate program$/i }).click();

  const panel = page.locator(".activate-program-dialog");
  await expect(panel).toBeVisible({ timeout: 10_000 });

  const measurements = await page.evaluate(() => {
    const p = document.querySelector(".activate-program-dialog");
    if (!p) return { ok: false };
    const r = p.getBoundingClientRect();
    const shell = p.querySelector(".activate-program-picker-shell");
    const cs = shell ? getComputedStyle(shell) : null;
    return {
      ok: true,
      width: r.width,
      gridCols: cs?.gridTemplateColumns ?? "",
    };
  });

  expect(measurements.ok).toBe(true);
  expect(
    measurements.width,
    `Dialog width should be ≥ 800 px at 1440 viewport, got ${measurements.width?.toFixed(2)} px`,
  ).toBeGreaterThanOrEqual(800);

  // Single-column means the grid resolves to ONE track. The string can
  // be "1fr" or a computed pixel value like "797.79px" depending on
  // browser. The invariant is: no gap-separated second column.
  const gridCols = measurements.gridCols ?? "";
  const trackCount = gridCols.trim().split(/\s+/).filter(Boolean).length;
  expect(
    trackCount,
    `Picker shell should be single-column inside the dialog, got grid-template-columns="${gridCols}"`,
  ).toBe(1);
});
});
