import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * Phase 9 regression test — `.app-page` shell unification.
 *
 * Every `(app)` route renders a `<section class="app-page {page}-page">`
 * wrapper that inherits `max-width`, `gap`, and `padding` from the single
 * `.app-page` rule in `styles.css`. Before Phase 9 each page carried its
 * own bespoke tokens (`.feed-page` at 720 px, `.schedule-page` at 1280,
 * etc. — see MT-43). Without this assertion the rule drifts the next
 * time someone adds a page and forgets to reuse `.app-page`.
 *
 * The test logs in once, walks every converted route, reads the computed
 * style of the `.app-page` element, and asserts the three shell tokens
 * are exactly equal across all routes. A hard `toBe` check is the point
 * — "close enough" is exactly how the drift started the first time.
 */

const EXPECTED_MAX_WIDTH = "1200px";
// Phase 23 (MT-74): `.app-page` owns horizontal inset alone, stepping
// 32 px desktop → 20 px tablet (≤1024) → 12 px phone (≤640). Viewport
// below is 1440 → desktop step.
const EXPECTED_PADDING = "24px 32px 48px";
const EXPECTED_GAP = "24px";

const ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: "/dashboard", heading: "Dashboard" },
  { path: "/schedule", heading: "Schedule" },
  { path: "/active-programs", heading: "Active Programs" },
  { path: "/log", heading: "Log" },
  { path: "/stats", heading: "Stats" },
  { path: "/library", heading: "Library" },
  { path: "/discover", heading: "Discover" },
  { path: "/workspace", heading: "Workspace" },
  { path: "/feed", heading: "Feed" },
  { path: "/starred", heading: "Starred" },
];

test.describe.configure({ mode: "serial", retries: 0 });

test("every (app) route renders `.app-page` with identical shell tokens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  for (const { path, heading } of ROUTES) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: heading }).first(),
    ).toBeVisible({ timeout: 15_000 });

    const shell = page.locator(".app-page").first();
    await expect(shell, `.app-page wrapper missing on ${path}`).toBeVisible();

    const styles = await shell.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return {
        maxWidth: s.maxWidth,
        padding: s.padding,
        rowGap: s.rowGap,
      };
    });

    expect(styles.maxWidth, `max-width on ${path}`).toBe(EXPECTED_MAX_WIDTH);
    expect(styles.padding, `padding on ${path}`).toBe(EXPECTED_PADDING);
    expect(styles.rowGap, `row-gap on ${path}`).toBe(EXPECTED_GAP);
  }

  await apiLogout(page);
});
