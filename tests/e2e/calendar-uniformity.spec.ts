import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 26 regression test — MT-83 calendar day-cell uniformity.
 *
 * Pre-Phase-26 `.month-calendar-cell` (schedule) and `.log-hub-calendar-cell`
 * (log) carried bespoke chrome — 68 vs 72 min-height, 4 vs 6 px radius,
 * 0.08 vs 0.10 border alpha. Phase 26 extracts `.calendar-day-cell` with
 * log-ratified tokens (72 / 6 / --border-2) and co-applies it on both
 * grids; marker overlays (schedule pills vs log bg-fill) stay per-page.
 *
 * This spec grabs the first non-selected, non-today, non-intensity cell
 * on each grid at a desktop viewport and asserts border-radius, border
 * top-color, and background-color match exactly. Width stays per-page
 * (schedule's side panel narrows its grid) and is not asserted.
 */

type CellMetrics = {
  borderRadius: string;
  borderTopColor: string;
  backgroundColor: string;
};

async function measureFirstBaseCell(
  page: import("@playwright/test").Page,
  selector: string,
): Promise<CellMetrics> {
  await page.locator(selector).first().waitFor({ state: "visible", timeout: 15_000 });
  const result = await page.evaluate((sel) => {
    const cells = Array.from(
      document.querySelectorAll(sel),
    ) as HTMLElement[];
    const base = cells.find((el) => {
      const inMonth = el.getAttribute("data-in-month");
      const today = el.getAttribute("data-today");
      const selected = el.getAttribute("data-selected");
      const intensity = el.getAttribute("data-intensity");
      return (
        inMonth !== "false" &&
        today !== "true" &&
        selected !== "true" &&
        (intensity === null || intensity === "0")
      );
    });
    if (!base) return null;
    const cs = window.getComputedStyle(base);
    return {
      borderRadius: cs.borderRadius,
      borderTopColor: cs.borderTopColor,
      backgroundColor: cs.backgroundColor,
    };
  }, selector);
  if (!result) throw new Error(`no base ${selector} cell found`);
  return result;
}

test("schedule + log calendars share chrome (radius / border / bg)", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  await page.goto("/schedule", { waitUntil: "domcontentloaded" });
  const schedule = await measureFirstBaseCell(page, ".month-calendar-cell");

  await page.goto("/log", { waitUntil: "domcontentloaded" });
  const log = await measureFirstBaseCell(page, ".log-hub-calendar-cell");

  expect(schedule.borderRadius).toBe(log.borderRadius);
  expect(schedule.borderTopColor).toBe(log.borderTopColor);
  expect(schedule.backgroundColor).toBe(log.backgroundColor);

  expect(schedule.borderRadius).toBe("6px");
  expect(schedule.borderTopColor).toBe("rgba(255, 255, 255, 0.1)");
  expect(schedule.backgroundColor).toBe("rgb(35, 35, 37)");

  await apiLogout(page);
});
