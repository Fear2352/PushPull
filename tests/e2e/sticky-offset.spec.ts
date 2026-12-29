import { execSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 47 regression test — MT-139 (sticky offset) + MT-142
 * (filter panel scroll behaviour).
 *
 * MT-139: every page-level sticky element used `top: 16px` (filter panel)
 * or `top: 24px` (settings nav), clipping the first 32-40 px of content
 * behind the 56 px sticky `.app-topbar` once the user scrolled. Phase 47
 * introduces `--app-topbar-h: 56px` and rewires `.settings-nav` to
 * `top: var(--app-topbar-h)`.
 *
 * MT-142: `.unified-filter-panel-wrap` was sticky at `top: 16px` even
 * though the panel can exceed the available scroll-window height on
 * compact desktops (panel height ~771 px vs usable height ~664 px on
 * 1280×720), making the bottom of the panel unreachable. Phase 47 drops
 * `position: sticky` from the wrap entirely so the panel scrolls with
 * the page.
 *
 * Single-test layout (one login → many assertions) so the dev nginx
 * 5r/m + burst=3 auth zone doesn't trip on back-to-back logins.
 */

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // best-effort
  }
});

async function readStickyTops(page: Page): Promise<
  Array<{ selector: string; top: number; rectTop: number }>
> {
  return await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("*")).filter(
      (el) => getComputedStyle(el).position === "sticky",
    );
    return els.map((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const cls = el.className && typeof el.className === "string"
        ? `.${el.className.split(/\s+/).filter(Boolean).join(".")}`
        : el.tagName.toLowerCase();
      return { selector: cls, top: parseFloat(cs.top || "0"), rectTop: r.top };
    });
  });
}

test("Phase 47 — sticky offset + filter panel scroll behaviour (MT-139, MT-142)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // The token must be defined and resolve to 56 px.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/discover");
  const tokenValue = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-topbar-h")
      .trim(),
  );
  expect(tokenValue).toBe("56px");

  // MT-142: the unified filter panel wrap is no longer sticky on any of
  // the pages that mount it. Walk a few representative routes.
  for (const route of [
    "/discover",
    "/library",
    "/users/qa-user",
  ] as const) {
    await page.goto(route);
    const wrap = page.locator("aside.unified-filter-panel-wrap");
    await expect(wrap).toBeVisible();
    const wrapPos = await wrap.evaluate(
      (el) => getComputedStyle(el).position,
    );
    expect(
      wrapPos,
      `expected ${route} unified-filter-panel-wrap to be non-sticky after Phase 47`,
    ).not.toBe("sticky");
  }

  // MT-139: any sticky element on /settings/profile must clear the
  // 56 px topbar after scroll. Settings-nav is the canonical case.
  await page.goto("/settings/profile");
  await page.evaluate(() => window.scrollTo(0, 600));
  const settingsTops = await readStickyTops(page);
  for (const e of settingsTops) {
    if (
      e.selector.includes("app-topbar") ||
      e.selector.includes("app-sidebar") ||
      e.selector.includes("rate-limit-banner")
    ) {
      // These deliberately keep `top: 0` (topbar itself / full-viewport
      // sidebar / banner that stacks above the topbar).
      continue;
    }
    expect(
      e.rectTop,
      `${e.selector} clipping ${56 - e.rectTop}px behind topbar`,
    ).toBeGreaterThanOrEqual(56);
  }

  // MT-142 compact desktop reachability: at 1280×720 the panel must be
  // fully reachable by scrolling — i.e. its full height fits within the
  // document and isn't trapped under a sticky offset that exceeds the
  // usable viewport.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/discover");
  await page.locator("aside.unified-filter-panel-wrap").waitFor();
  const panelMath = await page.evaluate(() => {
    const wrap = document.querySelector(".unified-filter-panel-wrap");
    if (!wrap) return null;
    const r = wrap.getBoundingClientRect();
    return {
      panelHeight: r.height,
      panelInDocument:
        r.top + window.scrollY + r.height <= document.documentElement.scrollHeight,
      docScrollHeight: document.documentElement.scrollHeight,
    };
  });
  expect(panelMath, "unified-filter-panel-wrap must be present").not.toBeNull();
  expect(panelMath!.panelInDocument).toBe(true);
});
