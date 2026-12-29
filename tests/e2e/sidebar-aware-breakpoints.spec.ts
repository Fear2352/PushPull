import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 29 regression test — sidebar-aware collapse breakpoint.
 *
 * Four (app) pages now share a single 1200 px collapse breakpoint
 * (MT-90, MT-94, MT-100, MT-117). Each rule must:
 *   - render its 2-col layout at viewport ≥ 1201
 *   - collapse to 1-col at viewport ≤ 1200
 *
 * Single test (single login) walks all four pages at the boundary
 * pair to keep auth-throttle pressure low.
 */

interface Probe {
  route: string;
  selector: string;
  twoCol: (cols: string) => boolean;
  oneCol: (cols: string) => boolean;
}

const PROBES: Probe[] = [
  {
    // 3-col → 2-col at 1200 (the page collapses TWICE — 3→2 at 1200,
    // 2→1 at 640 — this probe asserts the 1200 boundary by checking
    // column count parity).
    route: "/dashboard",
    selector: ".dashboard-quick-grid",
    twoCol: (cols) => cols.split(" ").length === 3,
    oneCol: (cols) => cols.split(" ").length === 2,
  },
  {
    route: "/stats",
    selector: ".stats-heatmap-grid",
    twoCol: (cols) => cols.split(" ").length === 2,
    oneCol: (cols) => cols.split(" ").length === 1,
  },
  {
    route: "/discover",
    selector: ".discover-layout",
    twoCol: (cols) => cols.split(" ").length === 2,
    oneCol: (cols) => cols.split(" ").length === 1,
  },
  {
    route: "/settings/profile",
    selector: ".settings-shell",
    twoCol: (cols) => cols.split(" ").length === 2,
    oneCol: (cols) => cols.split(" ").length === 1,
  },
];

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

test("sidebar-aware breakpoint flips at 1200 px on all four (app) pages (Phase 29)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  const failures: string[] = [];

  // 2-col side first so the page is loaded once per route at the wider
  // viewport before resize down to 1199.
  for (const probe of PROBES) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(probe.route);
    await page.waitForSelector(probe.selector);
    const wideCols = await page.evaluate(
      (sel) => getComputedStyle(document.querySelector(sel)!).gridTemplateColumns,
      probe.selector,
    );
    if (!probe.twoCol(wideCols)) {
      failures.push(`${probe.route} @ 1280: expected 2-col, got "${wideCols}"`);
    }

    await page.setViewportSize({ width: 1199, height: 800 });
    // Tiny wait for the resize observer to settle.
    await page.waitForTimeout(50);
    const narrowCols = await page.evaluate(
      (sel) => getComputedStyle(document.querySelector(sel)!).gridTemplateColumns,
      probe.selector,
    );
    if (!probe.oneCol(narrowCols)) {
      failures.push(`${probe.route} @ 1199: expected 1-col, got "${narrowCols}"`);
    }
  }

  expect(failures, failures.join("\n")).toEqual([]);
});
