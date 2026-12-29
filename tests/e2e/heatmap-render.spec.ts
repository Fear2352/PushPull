import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * Phase 52 regression test — heatmap rework v3 (MuscleMap SVG paths).
 *
 * The previous Phase 6 + Phase 34 hand-authored silhouettes failed user
 * satisfaction (MT-20 → MT-95 → MT-152: "blob silhouette"). v3 replaces
 * them with paths mechanically extracted from melihcolpan/MuscleMap
 * (MIT-licensed Swift sources) by `extract-musclemap.mjs`. Each backend
 * `svg_region_id` is rendered as one `<g data-region-id>` containing
 * one or more `<path>`s; the `<g>`'s fill is bound to the volume-color
 * ramp.
 *
 * One test, one login — keeps the dev nginx api-zone rate-limit
 * headroom intact across the suite (matches the convention in
 * page-width-unified.spec.ts).
 */

const BACKEND_REGION_IDS = [
  "chest",
  "abs",
  "biceps",
  "obliques",
  "quads",
  "adductors",
  "shoulders",
  "triceps",
  "forearms",
  "neck",
  "calves",
  "upper_back",
  "lats",
  "lower_back",
  "glutes",
  "hamstrings",
] as const;

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[heatmap-render.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test("Stats heatmap renders MuscleMap SVG regions, ramp colours, and click filtering", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.goto("/stats");
  await page.waitForSelector(".muscle-heatmap-svg");

  // ── Structure: front + back panels ──────────────────────────────────
  const panels = page.locator(".muscle-heatmap-panel");
  await expect(panels).toHaveCount(2);

  // ── Coverage: every backend region maps to at least one <g> ─────────
  for (const regionId of BACKEND_REGION_IDS) {
    const groups = page.locator(`g[data-region-id="${regionId}"]`);
    const count = await groups.count();
    expect(
      count,
      `region '${regionId}' missing from both silhouettes`,
    ).toBeGreaterThanOrEqual(1);

    for (let i = 0; i < count; i++) {
      const fill = await groups.nth(i).getAttribute("fill");
      expect(
        fill,
        `region '${regionId}' panel ${i} has no fill attribute`,
      ).toBeTruthy();
      expect(fill === "var(--surface-3)" || fill!.startsWith("hsl(")).toBe(
        true,
      );
    }
  }

  // ── Volume ramp: at least one trained region renders an hsl fill ────
  const fills = await page.$$eval("g[data-region-id]", (groups) =>
    groups.map((g) => g.getAttribute("fill")),
  );
  const trained = fills.filter((f) => f && f.startsWith("hsl("));
  expect(
    trained.length,
    "no region rendered with a volume-driven hsl fill — ramp may be broken",
  ).toBeGreaterThan(0);

  // ── Click filtering: a trained region click surfaces the badge ──────
  const targetSelector = await page.evaluate(() => {
    const groups = document.querySelectorAll("g[data-region-id]");
    for (const g of groups) {
      const fill = g.getAttribute("fill");
      if (fill && fill.startsWith("hsl(")) {
        return g.getAttribute("data-region-id");
      }
    }
    return null;
  });
  expect(targetSelector, "no trained region found to click").toBeTruthy();

  // SVG <g> has no painted area; click a child <path> so the click hits
  // an actual hit-test region (clicks on <g> bbox often miss).
  await page
    .locator(`g[data-region-id="${targetSelector}"] path`)
    .first()
    .click();

  // The atomic muscle table renders a "Filtered to ..." badge after a
  // region click (existing Phase 34 behaviour, preserved).
  await expect(page.locator("text=/Filtered to /i")).toBeVisible({
    timeout: 2_000,
  });
});
