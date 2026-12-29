import { execSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
  runAccessibilityScan,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 57.Z regression — dropdown uniformity.
 *
 * Phase 57 swept every remaining native `<select>` in the app onto the
 * canonical Popover-based `<Select>` (commit pickers, visibility,
 * pagination per-page, exercise muscle chips, program weekday offset).
 * The end-state invariant: every visible dropdown trigger must be a
 * `[role="combobox"]` button — no `<select>` element should be
 * rendered inside `[data-app-shell]` content.
 *
 * One auth session walks every representative surface in sequence so
 * the spec stays fast and avoids brittleness from repeated CSRF dances.
 * On each page we assert: (a) ≥ 1 `[role="combobox"]` trigger renders
 * (so we know we're on the right page), (b) zero `<select>` elements
 * are rendered (so a future regression that re-introduces a native
 * `<select>` is caught while the diff is still in review).
 */

const VIEWPORT = { width: 1440, height: 900 };

async function expectComboboxOnly(page: Page, debugLabel: string) {
  const triggers = await page.locator('[role="combobox"]').count();
  expect(
    triggers,
    `${debugLabel} must render at least one canonical <Select> trigger`,
  ).toBeGreaterThan(0);
  const nativeSelects = await page.locator("select").count();
  expect(
    nativeSelects,
    `${debugLabel} must not render any native <select> — Phase 57`,
  ).toBe(0);
}

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // Best-effort cache clear to keep progressive:auth throttle off our
    // back — test still runs if the container name drifts.
  }
});

test.describe("UI Polish Phase 57 — dropdown uniformity", () => {
  test("every swapped surface uses canonical <Select>", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(VIEWPORT);
    await apiLoginAsQaUser(page);

    // 1) /discover — filter panel sort + visibility selects.
    await page.goto("/discover", { waitUntil: "domcontentloaded" });
    await page
      .locator('[role="combobox"]')
      .first()
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(page, "/discover");

    // 2) Workout detail — commit picker. Find a real qa-user workout.
    //    `/library` returns a `{type, data}` discriminated union per row.
    const workoutSlug = await page.evaluate(async () => {
      const resp = await fetch(
        "https://api.push-pull.dev/library?types=workout&per_page=1",
        { credentials: "include" },
      );
      const json = (await resp.json()) as {
        data?: Array<{ type?: string; data?: { slug?: string } }>;
      };
      const row = json?.data?.[0];
      return row?.data?.slug ?? null;
    });
    expect(
      workoutSlug,
      "qa-user must have at least one workout",
    ).not.toBeNull();
    await page.goto(`/users/qa-user/workouts/${workoutSlug}`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("combobox", { name: /workout commit/i })
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(page, `/users/qa-user/workouts/${workoutSlug}`);

    // 3) /library/workouts/new — visibility selector. Accessible name is
    //    "Visibility" via `<label for="workout-visibility">`.
    await page.goto("/library/workouts/new", {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("combobox", { name: "Visibility" })
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(page, "/library/workouts/new");

    // 4) /library — Pagination per-page picker.
    await page.goto("/library?per_page=10", {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("combobox", { name: "Items per page" })
      .first()
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(page, "/library");

    // 5) Exercise edit — visibility selector + per-chip muscle category
    //    `<Select>` (only the visibility one is asserted by name; the
    //    no-native-select sweep covers chip selectors implicitly).
    const exerciseSlug = await page.evaluate(async () => {
      const resp = await fetch(
        "https://api.push-pull.dev/library?types=exercise&per_page=1",
        { credentials: "include" },
      );
      const json = (await resp.json()) as {
        data?: Array<{ type?: string; data?: { slug?: string } }>;
      };
      const row = json?.data?.[0];
      return row?.data?.slug ?? null;
    });
    expect(
      exerciseSlug,
      "qa-user must have at least one exercise",
    ).not.toBeNull();
    await page.goto(`/users/qa-user/exercises/${exerciseSlug}/edit`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("combobox", { name: "Visibility" })
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(
      page,
      `/users/qa-user/exercises/${exerciseSlug}/edit`,
    );

    // 6) /library/programs/new — visibility + (when weekday view active)
    //    weekday offset selector.
    await page.goto("/library/programs/new", {
      waitUntil: "domcontentloaded",
    });
    const weekdayTab = page.getByRole("tab", { name: /^weekday$/i });
    if (await weekdayTab.count()) {
      await weekdayTab.click();
    }
    await page
      .getByRole("combobox", { name: "Visibility" })
      .waitFor({ state: "attached", timeout: 15_000 });
    await expectComboboxOnly(page, "/library/programs/new");

    // 57.Z.2 — axe sweep on a representative swapped surface. Re-uses
    // the project's standard known-issue carve-outs so this targeted
    // scan tracks the broader accessibility.spec.ts gate.
    await runAccessibilityScan(page, {
      disableRules: [
        "color-contrast",
        "aria-prohibited-attr",
        "scrollable-region-focusable",
      ],
    });

    await apiLogout(page);
  });
});
