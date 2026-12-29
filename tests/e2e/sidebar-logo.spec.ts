import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 24 regression — sidebar logo rework + marketing hover
 * unification (MT-77, MT-128) + collapsed-state profile icon (MT-76).
 *
 * These are live-DOM + live-CSS assertions that cannot be expressed in
 * the vitest/jsdom environment (happy-dom won't compute colours from
 * :hover state, and we want to lock the rendered attribute on the real
 * Next.js Link). Keeping both layers means a CSS-only regression is
 * caught even if the component-level test still passes.
 */

test.describe("Sidebar logo + marketing hover (Phase 24)", () => {
  test("expanded sidebar renders the marketing .nav-logo wordmark", async ({
    page,
  }) => {
    await apiLoginAsQaUser(page);
    // The SidebarProvider restores from localStorage — force the
    // expanded state so the test is independent of prior runs.
    await page.goto("/dashboard");
    await page.evaluate(() =>
      window.localStorage.removeItem("sidebar-collapsed"),
    );
    await page.reload();
    await page.waitForSelector(".app-sidebar");

    const sidebar = page.locator(".app-sidebar");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");

    const wordmark = page.locator(".app-sidebar-logo .nav-logo");
    await expect(wordmark).toHaveCount(1);
    await expect(wordmark).toHaveText("PUSH-PULL.");

    const dot = wordmark.locator(".nav-logo-dot");
    await expect(dot).toHaveCount(1);
    await expect(dot).toHaveText("-PULL.");

    // The legacy .app-sidebar-logo-text span is gone from the DOM.
    await expect(page.locator(".app-sidebar-logo-text")).toHaveCount(0);

    // Mark is rendered (for collapsed state) but display:none in
    // expanded mode.
    const mark = page.locator(".app-sidebar-logo-mark");
    await expect(mark).toHaveCount(1);
    await expect(mark).toHaveCSS("display", "none");
  });

  test("collapsed sidebar renders the P-in-square mark and a profile Link", async ({
    page,
  }) => {
    await apiLoginAsQaUser(page);
    await page.goto("/dashboard");
    await page.evaluate(() =>
      window.localStorage.setItem("sidebar-collapsed", "1"),
    );
    await page.reload();
    await page.waitForSelector(".app-sidebar");

    const sidebar = page.locator(".app-sidebar");
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");

    const mark = page.locator(".app-sidebar-logo-mark");
    await expect(mark).toHaveText("P");
    await expect(mark).not.toHaveCSS("display", "none");

    // MT-76: profile icon is rendered in the collapsed footer as a
    // proper <a> so middle-click / new-tab open work.
    const profileLink = page.locator(
      '.app-sidebar-footer a[aria-label="Profile"]',
    );
    await expect(profileLink).toHaveCount(1);
    await expect(profileLink).toHaveAttribute("href", "/users/qa-user");

    // Wordmark is hidden in collapsed mode.
    const wordmark = page.locator(".app-sidebar-logo .nav-logo");
    await expect(wordmark).toHaveCSS("display", "none");
  });

  test("marketing .nav-logo hover resolves to the --accent token (MT-128)", async ({
    page,
  }) => {
    // Marketing page renders the same .nav-logo selector. We assert the
    // CSS contract rather than doing a real hover then reading computed
    // style — Playwright's hover triggers :hover reliably, but we also
    // want an explicit record that the selector is merged.
    await page.goto("/");
    await page.waitForSelector(".nav-logo");

    const rule = await page.evaluate(() => {
      const accent = getComputedStyle(document.documentElement)
        .getPropertyValue("--accent")
        .trim();
      // Find the :hover rule
      const hoverRules: string[] = [];
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList | undefined;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        if (!rules) continue;
        for (const r of Array.from(rules)) {
          const selector = (r as CSSStyleRule).selectorText;
          if (selector && selector.includes(".nav-logo:hover")) {
            hoverRules.push((r as CSSStyleRule).cssText);
          }
        }
      }
      return { accent, hoverRules };
    });

    expect(rule.accent).toBeTruthy();
    expect(rule.hoverRules.length).toBeGreaterThan(0);
    // The rule must bind color: var(--accent) — the MT-128 fix replaced
    // the legacy opacity-0.8 fade.
    const joined = rule.hoverRules.join("\n");
    expect(joined).toMatch(/color:\s*var\(--accent\)/);
    expect(joined).not.toMatch(/opacity:\s*0\.8/);

    // Hover the logo and assert the renderer actually flips the
    // computed colour to the accent token. Uses page.mouse.move at the
    // logo's centre because locator.hover() in headless Chromium does
    // not always dispatch a real pointer-move event.
    const logo = page.locator(".nav-logo").first();
    await logo.scrollIntoViewIfNeeded();
    const box = await logo.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(() => {
      const el = document.querySelector(".nav-logo");
      if (!el) return false;
      const c = getComputedStyle(el).color;
      // --accent is #d4ff00 in dark mode → rgb(212, 255, 0).
      return /rgb\(\s*212,\s*255,\s*0\s*\)/.test(c);
    }, { timeout: 2_000 });
  });
});
