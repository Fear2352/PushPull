import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 23 regression test — MT-74 shell-inset collapse.
 *
 * Pre-Phase-23 `.app-shell-content` carried horizontal padding (32 px
 * desktop, 16 px ≤768) AND `.app-page` carried its own horizontal
 * padding (24 px desktop, 16 px ≤640). The two stacked, producing
 * 40 px per side at 768 and 32 px per side at 375 — too much void on
 * narrow viewports. Phase 23 strips horizontal from `.app-shell-content`
 * and hands sole horizontal-inset ownership to `.app-page`, stepping
 * 32 → 20 → 12 px across desktop / tablet / phone.
 *
 * This test asserts the step table on three representative pages at
 * the four named breakpoints. Page choice mirrors the MT-74 planning
 * doc (dashboard for the top nav entry, library + discover for list
 * surfaces). Vertical padding stays on `.app-shell-content`; we also
 * assert its horizontal is now zero so the next drift gets caught.
 */

const PAGES = ["/dashboard", "/library", "/discover"] as const;

type Viewport = { width: number; height: number; label: string; expectedPageLR: number };

const VIEWPORTS: ReadonlyArray<Viewport> = [
  { width: 1440, height: 900, label: "desktop-1440", expectedPageLR: 32 },
  { width: 1024, height: 768, label: "tablet-1024", expectedPageLR: 20 },
  { width: 768, height: 1024, label: "tablet-768", expectedPageLR: 20 },
  { width: 375, height: 812, label: "phone-375", expectedPageLR: 12 },
];

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort — local-only; CI runner resets containers between runs.
  }
});

test("`.app-page` owns the horizontal inset with 32 → 20 → 12 stepping", async ({
  page,
}) => {
  test.setTimeout(120_000);

  // Log in at a stable desktop viewport first; subsequent resizes stay
  // inside the same browser context.
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  for (const { width, height, label, expectedPageLR } of VIEWPORTS) {
    await page.setViewportSize({ width, height });

    for (const path of PAGES) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await page
        .locator(".app-page")
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });

      const measured = await page.evaluate(() => {
        const shell = document.querySelector(
          ".app-shell-content",
        ) as HTMLElement | null;
        const appPage = document.querySelector(
          ".app-page",
        ) as HTMLElement | null;
        if (!shell || !appPage) {
          return null;
        }
        const sc = window.getComputedStyle(shell);
        const pc = window.getComputedStyle(appPage);
        return {
          shellPL: parseFloat(sc.paddingLeft),
          shellPR: parseFloat(sc.paddingRight),
          pagePL: parseFloat(pc.paddingLeft),
          pagePR: parseFloat(pc.paddingRight),
        };
      });

      expect(
        measured,
        `${path} @ ${label}: expected .app-shell-content + .app-page to exist`,
      ).not.toBeNull();
      // Shell content surrenders horizontal inset entirely — Phase 23.
      expect(
        measured!.shellPL,
        `${path} @ ${label}: .app-shell-content padding-left should be 0`,
      ).toBe(0);
      expect(
        measured!.shellPR,
        `${path} @ ${label}: .app-shell-content padding-right should be 0`,
      ).toBe(0);
      // App-page owns horizontal inset, stepped per breakpoint.
      expect(
        measured!.pagePL,
        `${path} @ ${label}: .app-page padding-left should be ${expectedPageLR}`,
      ).toBe(expectedPageLR);
      expect(
        measured!.pagePR,
        `${path} @ ${label}: .app-page padding-right should be ${expectedPageLR}`,
      ).toBe(expectedPageLR);
    }
  }

  await apiLogout(page);
});
