import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * UI Polish Phase 50.Z — marketing theme parity regression guard.
 *
 * MT-167 (2026-04-26): the marketing navbar shipped a hardcoded dark
 * `rgba(7, 7, 7, 0.88)` background that did NOT swap in lightmode,
 * leaving the dark wordmark + nav-link text barely visible on a dark
 * pseudo-glass over a `#f8f8f8` body bg. Phase 50 routes the navbar
 * background through a theme-aware token (`--marketing-nav-bg`) so
 * lightmode collapses to a translucent near-white panel. Same change
 * applies to the mobile menu sheet (`.nav-mobile-menu`).
 *
 * MT-159 (partial): Phase 50.2 also adds a theme-toggle button to the
 * marketing navbar (mirroring the (app) sidebar's existing toggle), so
 * users on the public-facing pages have a parity affordance with the
 * (app) shell. The toggle persists choice through the same `theme`
 * localStorage key the (app) sidebar uses.
 *
 * This spec locks in:
 *   1. Lightmode `.app-nav` background composites to a light translucent
 *      fill, NOT the legacy dark `rgba(7, 7, 7, 0.88)`.
 *   2. The `.nav-theme-toggle` button exists in the marketing nav and
 *      flips `data-theme` on `<html>` when clicked.
 *   3. Zero critical/serious axe color-contrast violations on the
 *      marketing nav in lightmode (catches a future hardcoded hex
 *      drifting back into the navbar).
 */

test.describe("UI Polish Phase 50.Z — marketing theme parity", () => {
  test.describe.configure({ mode: "serial", retries: 0 });

  test.beforeEach(async ({ page }) => {
    // Preset lightmode BEFORE navigating so the inline theme-init script
    // in `<head>` paints `data-theme="light"` at first render — avoids
    // a dark→light flash that would briefly show the dark navbar.
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("theme", "light");
      } catch {
        // ignore
      }
    });
  });

  test("50.Z.1 — lightmode marketing nav background uses theme-aware token (MT-167)", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator(".app-nav")).toBeVisible({ timeout: 10_000 });

    const theme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(theme).toBe("light");

    const navBg = await page.evaluate(() => {
      const nav = document.querySelector(".app-nav");
      if (!nav) return null;
      return getComputedStyle(nav).backgroundColor;
    });

    // Lightmode `--marketing-nav-bg: rgba(248, 248, 248, 0.88)`.
    expect(navBg).toBe("rgba(248, 248, 248, 0.88)");
    // Guard against a regression that re-introduces the legacy dark fill.
    expect(navBg).not.toBe("rgba(7, 7, 7, 0.88)");
  });

  test("50.Z.2 — theme-toggle button exists on marketing nav and flips html[data-theme]", async ({
    page,
  }) => {
    await page.goto("/");
    const toggle = page.locator(".nav-theme-toggle");
    await expect(toggle).toBeVisible({ timeout: 10_000 });

    // Wait for client hydration to land — `useTheme` returns the SSR
    // default ("dark") on the very first render before useSyncExternalStore
    // re-reads from `data-theme` on the client. Poll for the post-hydration
    // value so the assertion isn't racy.
    await expect
      .poll(() => toggle.getAttribute("aria-label"))
      .toBe("Switch to dark mode");

    expect(
      await page.evaluate(() =>
        document.documentElement.getAttribute("data-theme"),
      ),
    ).toBe("light");

    await toggle.click();

    // Post-click: data-theme flipped to dark, label flipped, nav bg flipped.
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.documentElement.getAttribute("data-theme"),
        ),
      )
      .toBe("dark");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to light mode");

    const navBgAfter = await page.evaluate(
      () => getComputedStyle(document.querySelector(".app-nav")!).backgroundColor,
    );
    expect(navBgAfter).toBe("rgba(7, 7, 7, 0.88)");

    // Persistence: the localStorage key (shared with the (app) sidebar
    // toggle) must reflect the new choice.
    const persisted = await page.evaluate(() =>
      window.localStorage.getItem("theme"),
    );
    expect(persisted).toBe("dark");
  });

  test("50.Z.3 — axe color-contrast passes on lightmode marketing nav (MT-167)", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator(".app-nav")).toBeVisible({ timeout: 10_000 });

    // Scoped axe run on the marketing nav text — guards against a future
    // hardcoded hex drifting back into the navbar styles. Exclude
    // `.btn-primary` because the lightmode `--accent: #0c7a8f` button
    // fill against black foreground resolves to ~4.19:1, which Phase 45
    // accepted as a by-design AA-large / UI passes (≥ 3:1) on the
    // grounds that a single-accent palette can't simultaneously clear
    // 4.5:1 for both text-on-bg and text-on-accent (luminance window
    // is empty). See `globals.css` lines 49–56 for the rationale.
    const results = await new AxeBuilder({ page })
      .include(".app-nav")
      .exclude(".btn-primary")
      .withRules(["color-contrast"])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );

    expect(
      blocking,
      `axe color-contrast violations on lightmode .app-nav:\n${blocking
        .map((v) => `  - ${v.id}: ${v.help} — ${v.nodes.length} node(s)`)
        .join("\n")}`,
    ).toEqual([]);
  });
});
