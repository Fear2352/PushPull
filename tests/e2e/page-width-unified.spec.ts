import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, QA_USER } from "./fixtures/test-helpers";

/**
 * Phase 53 regression test — page-content vs topbar width unification.
 *
 * Pre-Phase-53 (MT-161) the topbar bg + `.app-shell-content` extended past
 * `.app-page` content on collapsed-sidebar wide viewports — the user saw
 * a navbar wider than the main content. Phase 53 unified every (app)
 * shell + page-content class to consume `--app-page-max-width` (1200 px),
 * so the topbar, shell-content, `.app-page`, `.user-profile-page`,
 * `.user-list-page`, and `.settings-shell` all align to the same visible
 * content rail.
 *
 * Walks one route per shell-class consumer at 1440 desktop and asserts
 * the topbar's bounding rect width equals the page-content shell's width
 * within ±2 px (sub-pixel tolerance only — the unification is exact, not
 * approximate). One test, one login — keeps the dev backend's auth
 * rate-limit headroom intact. The page-shell.spec.ts spec already covers
 * the canonical 10-route `.app-page` inventory; this spec is the single
 * gate for diverse-shell-class consumers of `--app-page-max-width`.
 */

const TOLERANCE_PX = 2;

interface RouteUnderTest {
  path: string;
  /** Locator selector for the page-content shell (.app-page or equivalent). */
  shellSelector: string;
}

const ROUTES: ReadonlyArray<RouteUnderTest> = [
  { path: "/dashboard", shellSelector: ".app-page" },
  { path: `/users/${QA_USER.username}`, shellSelector: ".user-profile-page" },
  {
    path: `/users/${QA_USER.username}/followers`,
    shellSelector: ".user-list-page",
  },
  { path: "/settings/profile", shellSelector: ".settings-shell" },
];

test("topbar width matches every page-content shell within ±2 px at 1440", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  for (const { path, shellSelector } of ROUTES) {
    await page.goto(path);

    const topbar = page.locator(".app-topbar").first();
    await expect(topbar, `topbar missing on ${path}`).toBeVisible({
      timeout: 15_000,
    });

    const shell = page.locator(shellSelector).first();
    await expect(
      shell,
      `${shellSelector} missing on ${path}`,
    ).toBeVisible({ timeout: 15_000 });

    const widths = await page.evaluate(
      ({ shellSel }) => {
        const tb = document.querySelector(".app-topbar");
        const sh = document.querySelector(shellSel);
        return {
          topbar: tb?.getBoundingClientRect().width ?? null,
          shell: sh?.getBoundingClientRect().width ?? null,
        };
      },
      { shellSel: shellSelector },
    );

    expect(widths.topbar, `topbar rect width on ${path}`).not.toBeNull();
    expect(widths.shell, `${shellSelector} rect width on ${path}`).not.toBeNull();

    const diff = Math.abs((widths.topbar ?? 0) - (widths.shell ?? 0));
    expect(
      diff,
      `topbar width (${widths.topbar}) vs ${shellSelector} width (${widths.shell}) on ${path} — diff ${diff}px exceeds ${TOLERANCE_PX}px tolerance`,
    ).toBeLessThanOrEqual(TOLERANCE_PX);
  }
});
