import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 45.Z — lightmode palette regression guard.
 *
 * MT-130 (2026-04-22): lightmode was shipping dark-mode-tuned greens /
 * lime that collapsed to 1.0-2.5:1 on `#f8f8f8` surfaces, failing both
 * WCAG AA text (4.5:1) and UI (3:1). Phase 45.3 routed
 * `.visibility-badge[data-visibility=…]` through theme-aware tokens
 * (`--visibility-public-fg`, …); Phase 45.4 split `PROGRAM_PALETTE`
 * into DARK / LIGHT arrays.
 *
 * This spec locks in:
 *   1. Lightmode `.visibility-badge[data-visibility="public"]` resolves
 *      to the green-900 token (`rgb(20, 83, 45)`), NOT the dark-mode
 *      green-400 (`rgb(74, 222, 128)`). A palette-token drift flips
 *      the computed colour and fails the spec.
 *   2. A targeted axe run with `color-contrast` ENABLED + scoped to
 *      `.visibility-badge` nodes surfaces zero critical/serious
 *      violations on `/library` in lightmode. Guards against a future
 *      selector override dropping back to a hardcoded hex.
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
      "[lightmode-palette setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.beforeEach(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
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

test("45.Z.1 — lightmode public badge resolves to green-900 token (MT-130)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsole = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServer = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);

  // Preset lightmode BEFORE navigating so the inline theme-init script
  // in `<head>` paints `data-theme="light"` on `<html>` at first render —
  // avoids a dark→light flash and a client-only-render mismatch for axe.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("theme", "light");
    } catch {
      // ignore
    }
  });

  await page.goto("/library");
  await expect(
    page.locator(".repo-row").first(),
  ).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // Theme attribute is the source of truth (set by the inline init script
  // and by `useTheme`). If this assertion fails the lightmode gate is
  // broken upstream — every downstream colour check is moot.
  const theme = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  expect(theme).toBe("light");

  const computed = await page.evaluate(() => {
    const badge = document.querySelector(
      '.visibility-badge[data-visibility="public"]',
    );
    if (!badge) return null;
    const cs = getComputedStyle(badge);
    return {
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderTopColor,
    };
  });

  expect(computed, "expected at least one public visibility badge on /library").not.toBeNull();
  // green-900 #14532d ⇒ rgb(20, 83, 45) — swapped in by the lightmode
  // `--visibility-public-fg` token. The old behaviour was
  // `rgb(74, 222, 128)` (green-400), which this assert fails.
  expect(computed!.color).toBe("rgb(20, 83, 45)");
  // bg + border composite off the same token-family (rgba variants).
  expect(computed!.backgroundColor).toBe("rgba(20, 83, 45, 0.08)");
  expect(computed!.borderColor).toBe("rgba(20, 83, 45, 0.3)");

  stopServer();
  stopConsole();
  await apiLogout(page);
});

test("45.Z.2 — axe color-contrast passes on lightmode .visibility-badge (MT-130)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const stopConsole = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServer = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);

  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("theme", "light");
    } catch {
      // ignore
    }
  });

  await page.goto("/library");
  await expect(
    page.locator(".repo-row").first(),
  ).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  // Scoped axe run: `color-contrast` is globally disabled in the shared
  // accessibility.spec.ts sweep because other long-standing filter-chip
  // styles fail it. Here we turn it back on but restrict the scan to the
  // visibility badges so only palette drift on those elements surfaces.
  const results = await new AxeBuilder({ page })
    .include('.visibility-badge')
    .withRules(["color-contrast"])
    .analyze();

  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );

  expect(
    blocking,
    `axe color-contrast violations on lightmode .visibility-badge:\n${blocking
      .map((v) => `  - ${v.id}: ${v.help} — ${v.nodes.length} node(s)`)
      .join("\n")}`,
  ).toEqual([]);

  stopServer();
  stopConsole();
  await apiLogout(page);
});
