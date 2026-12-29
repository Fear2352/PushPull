import { test, expect, type Page } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Asset-creation pages regression — UI Polish Phase 59 (MT-174 / 175 /
 * 179 / 180).
 *
 * Pins three load-bearing UI invariants on a single login walk (the
 * auth rate limiter at 5/min per IP, AppServiceProvider::boot, makes
 * one-login-per-test churn flaky for spec files this size):
 *
 *   1. (MT-179) Each `/library/{type}/new` form card fills the
 *      canonical 1200 px page-container — definitely above the
 *      legacy 720 px cap that MT-179 reports.
 *   2. (MT-180) Each `/new` Cancel link points at
 *      `/library?types={type}` (preserving the type filter). Click
 *      lands on `/library`, NOT a 404.
 *   3. (MT-174 / 175) The picker shell that sits inside the program
 *      day-builder, the Activate Program dialog, and the Log Workout
 *      dialog stacks vertically (filter rail above results) when its
 *      host container is narrow. The bundle / new picker — whose host
 *      now spans the full page-container after Phase 59.5 — sits
 *      side-by-side at 1440 px viewport.
 *
 * The single-test shape is the deliberate consequence of #4 in the
 * load-bearing invariants list: it pins behaviour across all four
 * `/new` form cards + four picker hosts in one ~30 s walk, which fits
 * inside the 5/min auth quota with one quota slot left for retries.
 */

test.describe.configure({ retries: 0 });

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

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

interface AssetTypeCase {
  type: "exercise" | "bundle" | "workout" | "program";
  newPath: string;
  heading: RegExp;
  cancelHref: string;
}

const ASSET_TYPES: readonly AssetTypeCase[] = [
  {
    type: "exercise",
    newPath: "/library/exercises/new",
    heading: /^new exercise$/i,
    cancelHref: "/library?types=exercise",
  },
  {
    type: "bundle",
    newPath: "/library/bundles/new",
    heading: /^new bundle$/i,
    cancelHref: "/library?types=bundle",
  },
  {
    type: "workout",
    newPath: "/library/workouts/new",
    heading: /^new workout$/i,
    cancelHref: "/library?types=workout",
  },
  {
    type: "program",
    newPath: "/library/programs/new",
    heading: /^new program$/i,
    cancelHref: "/library?types=program",
  },
];

interface ShellRect {
  shell: { width: number };
  panel: { top: number; bottom: number; right: number };
  results: { top: number; bottom: number; left: number };
}

async function readShellRect(
  page: Page,
  scopeSelector: string,
): Promise<ShellRect | null> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel) as HTMLElement | null;
    const shell = (root?.querySelector(".unified-filter-picker-shell")
      ?? document.querySelector(".unified-filter-picker-shell")) as
      | HTMLElement
      | null;
    if (!shell) return null;
    const panel = shell.querySelector(
      ".unified-filter-panel-wrap",
    ) as HTMLElement | null;
    const results = shell.querySelector(
      ".unified-filter-picker-results",
    ) as HTMLElement | null;
    if (!panel || !results) return null;
    const sr = shell.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    const rr = results.getBoundingClientRect();
    return {
      shell: { width: sr.width },
      panel: { top: pr.top, bottom: pr.bottom, right: pr.right },
      results: { top: rr.top, bottom: rr.bottom, left: rr.left },
    };
  }, scopeSelector);
}

test("asset creation pages — form cards, Cancel hrefs, picker host layout", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const watchers = startWatchers(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ── (MT-179 + MT-180) form card width + Cancel link on all 4 /new pages ──
  for (const { newPath, heading, cancelHref } of ASSET_TYPES) {
    await page.goto(newPath);
    await page
      .waitForLoadState("networkidle", { timeout: 5_000 })
      .catch(() => {});

    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible({ timeout: 10_000 });

    const widths = await page.evaluate(() => {
      const card = document.querySelector(
        ".exercise-form",
      ) as HTMLElement | null;
      const container = document.querySelector(".app-page") as HTMLElement | null;
      return {
        card: card?.getBoundingClientRect().width ?? null,
        container: container?.getBoundingClientRect().width ?? null,
      };
    });
    expect(widths.card).not.toBeNull();
    expect(widths.container).not.toBeNull();
    expect(widths.card!).toBeGreaterThan(720);
    expect(widths.card!).toBeLessThanOrEqual(widths.container!);

    const cancelLink = page.getByRole("link", { name: /^cancel$/i });
    await expect(cancelLink).toHaveAttribute("href", cancelHref);

    await cancelLink.click();
    await expect(
      page.getByRole("heading", { level: 1, name: /page not found/i }),
    ).toHaveCount(0);
    await page.waitForURL((url) => url.pathname === "/library", {
      timeout: 5_000,
    });
  }

  // ── (MT-175) Bundle /new — picker rail + results SIDE-BY-SIDE at 1440 px
  await page.goto("/library/bundles/new");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: /^new bundle$/i }),
  ).toBeVisible({ timeout: 10_000 });
  const bundleRect = await readShellRect(page, ".exercise-form");
  expect(bundleRect).not.toBeNull();
  // Side-by-side: rail's right is at or before results' left, with
  // matched top edges (within 24 px tolerance for sub-pixel rounding).
  expect(Math.abs(bundleRect!.panel.top - bundleRect!.results.top)).toBeLessThan(24);
  expect(bundleRect!.panel.right).toBeLessThanOrEqual(bundleRect!.results.left + 1);

  // ── (MT-174) Program day-builder picker — INLINE (not dialog) +
  //              rail ABOVE results inside narrow card host
  await page.goto("/library/programs/new");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: /^new program$/i }),
  ).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /^add day$/i }).first().click();
  await page.getByRole("button", { name: /^add workout$/i }).first().click();
  // No dialog with that label — the picker is now an inline section.
  await expect(
    page.getByRole("dialog", { name: /add workout to day/i }),
  ).toHaveCount(0);
  const inlinePicker = page.locator(
    'section[aria-label="Add workout to day"]',
  );
  await expect(inlinePicker).toBeVisible({ timeout: 10_000 });
  const dayBuilderRect = await readShellRect(
    page,
    'section[aria-label="Add workout to day"]',
  );
  expect(dayBuilderRect).not.toBeNull();
  expect(dayBuilderRect!.shell.width).toBeLessThan(1024);
  expect(dayBuilderRect!.panel.bottom).toBeLessThanOrEqual(
    dayBuilderRect!.results.top + 1,
  );

  // ── (MT-175) Activate Program dialog picker — rail ABOVE results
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
  const activateDialog = page.getByRole("dialog", {
    name: /activate a program/i,
  });
  await expect(activateDialog).toBeVisible({ timeout: 10_000 });
  const activateRect = await readShellRect(
    page,
    ".activate-program-dialog",
  );
  expect(activateRect).not.toBeNull();
  expect(activateRect!.shell.width).toBeLessThan(1024);
  expect(activateRect!.panel.bottom).toBeLessThanOrEqual(
    activateRect!.results.top + 1,
  );
  // Close the dialog before moving on.
  await activateDialog.getByRole("button", { name: /^close$/i }).click();
  await expect(activateDialog).toBeHidden({ timeout: 5_000 });

  // ── (MT-175) Log Workout dialog picker — rail ABOVE results
  await page.goto("/log");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: /^log$/i }),
  ).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /^log workout$/i }).first().click();
  const logDialog = page.getByRole("dialog", { name: /log workout/i });
  await expect(logDialog).toBeVisible({ timeout: 10_000 });
  const logRect = await readShellRect(page, ".log-workout-dialog");
  expect(logRect).not.toBeNull();
  expect(logRect!.shell.width).toBeLessThan(1024);
  expect(logRect!.panel.bottom).toBeLessThanOrEqual(logRect!.results.top + 1);

  watchers.stop();
  await apiLogout(page);
});
