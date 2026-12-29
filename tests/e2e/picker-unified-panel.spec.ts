import { test, expect, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Cross-picker `<UnifiedFilterPanel variant="picker">` smoke — Library +
 * Filter Rework Phase H.8 (2026-04-24).
 *
 * Every picker migrated in H.6 + H.7 mounts the same primitive:
 *   `<UnifiedFilterPanel variant="picker">` + `[data-slot="source"]`
 *   tri-pill ("My Library" / "Hidden" / "Public") + picker-shell grid
 *   (`.unified-filter-picker-shell` → 320 px rail + results column).
 *
 * This spec is the cross-surface regression gate for the load-bearing UI
 * invariants:
 *   1. Picker opens → `.unified-filter-panel[data-variant="picker"]` is
 *      present inside the dialog.
 *   2. Source tri-pill renders with three `role="tab"` pills. Default-
 *      selected pill is "My Library" (ratified decision 4 in the Phase H
 *      decision matrix).
 *   3. Clicking "Public" flips `aria-selected` on the tab AND updates the
 *      `data-source` attribute on the results column from `library` to
 *      `public`. The backing `useLibraryPickerFilters` hook swaps the
 *      query endpoint from `getLibrary` → `discover` on that flip — the
 *      pill→state→DOM chain is what this test pins.
 *   4. No console or server errors fire during the open + pill flip.
 *
 * Pickers exercised end-to-end here:
 *   - `LogWorkoutDialog`  (opens from `/log`)
 *   - `ActivateProgramDialog` (opens from `/active-programs`)
 *
 * The three exercise pickers (BlockBuilder, BundleExercisePicker,
 * BundleMergeConflictResolver) + `ProgramDayBuilder` share the exact
 * same primitive + same `useLibraryPickerFilters` backing, and are
 * covered at vitest-level in their per-component specs (H.6.4 + H.7.4).
 * We don't re-exercise them at E2E level because their triggers sit
 * behind deep commit-editor flows; the UI-shell invariants are
 * identical.
 *
 * Deep backend-boundary assertions (cross-owner pick → implicit fork
 * lands in `/library?is_library=false`, dedupe across pickers) are
 * covered by the Phase H backend feature-test suites:
 *   - `ImplicitForkDedupeTest` (H.2)
 *   - `CrossOwnerAutoForkTest` (H.3)
 *   - `LogCrossOwnerAutoForkTest` + `ActivateCrossOwnerAutoForkTest` (H.4)
 *
 * Those pin the invariant at the service + controller layer, where the
 * tests can assert against the DB directly without the E2E's modal-
 * click-through overhead.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[picker-unified-panel.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.afterAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);
  return {
    stop() {
      stopServerWatch();
      stopConsoleWatch();
    },
  };
}

/**
 * Shared picker-shape assertion: the picker's dialog contains a
 * `<UnifiedFilterPanel variant="picker">`, the source tri-pill renders
 * three pills, "My Library" is the default-selected pill, clicking
 * "Public" flips `aria-selected` AND updates the results column's
 * `data-source` attribute.
 */
async function assertPickerPanelContract(
  dialog: ReturnType<Page["locator"]>,
  pickerAriaLabel: string,
) {
  // The panel's DOM shape is an `<aside>` wrapper (carries the aria-label)
  // around a `<details>` element (carries the `data-variant` attr). Scope
  // via the aria-label + assert the inner details variant separately.
  const panelWrap = dialog.locator(
    `aside[aria-label="${pickerAriaLabel}"]`,
  );
  await expect(panelWrap).toBeVisible({ timeout: 10_000 });

  const panelDetails = panelWrap.locator(
    'details.unified-filter-panel[data-variant="picker"]',
  );
  await expect(panelDetails).toBeVisible();

  // Source tri-pill renders inside the panel body.
  const sourceRow = panelDetails.locator('[data-slot="source"]');
  await expect(sourceRow).toBeVisible();
  const pills = sourceRow.getByRole("tab");
  await expect(pills).toHaveCount(3);

  // Default-active pill: "My Library" (decision 4).
  const myLibraryPill = sourceRow.getByRole("tab", { name: /my library/i });
  await expect(myLibraryPill).toHaveAttribute("aria-selected", "true");

  const publicPill = sourceRow.getByRole("tab", { name: /^public$/i });
  await expect(publicPill).toHaveAttribute("aria-selected", "false");

  // Results column reflects the pill in its `data-source` attribute.
  const resultsColumn = dialog.locator(
    ".unified-filter-picker-results[data-source]",
  );
  await expect(resultsColumn).toHaveAttribute("data-source", "library");

  // Flip to Public → aria-selected swaps and data-source updates.
  await publicPill.click();
  await expect(publicPill).toHaveAttribute("aria-selected", "true");
  await expect(myLibraryPill).toHaveAttribute("aria-selected", "false");
  await expect(resultsColumn).toHaveAttribute("data-source", "public");

  // Flip back to My Library so the caller can close the dialog without
  // leaving the user on an unusual state.
  await myLibraryPill.click();
  await expect(resultsColumn).toHaveAttribute("data-source", "library");
}

test("LogWorkoutDialog picker: variant=picker + source tri-pill + pill flip updates data-source", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const watchers = startWatchers(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/log");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: /^Log$/i }),
  ).toBeVisible({ timeout: 10_000 });

  await page.getByRole("button", { name: /^log workout$/i }).first().click();

  const dialog = page.getByRole("dialog", { name: /log workout/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  await assertPickerPanelContract(dialog, "Log workout picker filters");

  // Close via X and confirm no console/server errors fired.
  await dialog.getByRole("button", { name: /^close$/i }).click();
  await expect(dialog).toBeHidden({ timeout: 5_000 });

  watchers.stop();
  await apiLogout(page);
});

test("ActivateProgramDialog picker: variant=picker + source tri-pill + pill flip updates data-source", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const watchers = startWatchers(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/active-programs");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Active Programs" }),
  ).toBeVisible({ timeout: 10_000 });

  await page
    .getByRole("button", { name: /activate program/i })
    .first()
    .click();

  const dialog = page.getByRole("dialog", { name: /activate a program/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  await assertPickerPanelContract(
    dialog,
    "Activate program picker filters",
  );

  // Close the dialog via the cancel affordance.
  await dialog
    .getByRole("button", { name: /^(cancel|close)$/i })
    .first()
    .click();
  await expect(dialog).toBeHidden({ timeout: 5_000 });

  watchers.stop();
  await apiLogout(page);
});
