import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 32.Z regression test — MT-92 intensity cascade.
 *
 * The logged-day marker used to be a full-cell background
 * (`[data-intensity="4"] { background: color-mix(...) }`) that won the
 * cascade over `[data-selected="true"] { background: var(--surface-3) }`
 * at equal specificity. The fix moves the marker into a `::before`
 * pill and drops the selected-state background, so every cell
 * (logged, selected, both) stays on surface-2.
 *
 * This spec pins the invariant: on /log?date=2026-04-02 (seeded as
 * "Ad-hoc session" on day 2 Thu, intensity 4), the selected logged
 * cell must render with accent border + surface-2 background, not the
 * prior green fill.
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

test("log intensity cascade — selected logged cell keeps surface-2 bg + accent border (MT-92)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/log?date=2026-04-02");

  const selected = page.locator(
    '.log-hub-calendar-cell[data-selected="true"]',
  );
  await expect(selected).toBeVisible();
  await expect(selected).toHaveAttribute("data-has-logs", "true");

  const styles = await selected.evaluate((el) => {
    const cs = getComputedStyle(el);
    const bs = getComputedStyle(el, "::before");
    return {
      background: cs.backgroundColor,
      borderColor: cs.borderTopColor,
      beforeContent: bs.content,
      beforeHeight: bs.height,
    };
  });

  // Accent border (MT-92 fix invariant — was masked by green bg).
  expect(styles.borderColor).toBe("rgb(212, 255, 0)");
  // surface-2 background (rgb(35, 35, 37) in the dev dark theme) —
  // the prior green `color-mix` fill must not paint.
  expect(styles.background).toBe("rgb(35, 35, 37)");
  // Pill rendered via ::before, 4 px tall.
  expect(styles.beforeContent).toBe('""');
  expect(styles.beforeHeight).toBe("4px");
});
