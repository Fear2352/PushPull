import { execSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 21 regression test — `<PageHeader />` rollout (MT-71).
 *
 * Every `(app)` page now renders a canonical `.page-header` block:
 *   - `<h1 class="page-header-title">` is always present at the top.
 *   - Any description is collapsed into a sibling `<button
 *     class="info-popover-trigger">` with `aria-expanded`. The inline
 *     `<p class="page-header-description">` is gone.
 *   - Mobile (≤640 px) stacks the right-slot below the title + applies
 *     a 50/50 flex split when `.page-header-actions` has exactly two
 *     action buttons.
 *
 * The three assertions live in one `test(...)` block so we only log in
 * once — each apiLoginAsQaUser call goes through `progressive:auth`
 * throttle, so keeping a single login keeps the spec friendly to the
 * progressive-rate-limit that guards auth routes in dev.
 *
 * `make dev-up` + seeded data required.
 */

const PAGES_WITH_HEADER: ReadonlyArray<{ path: string; title: RegExp }> = [
  { path: "/dashboard", title: /^Dashboard$/ },
  { path: "/schedule", title: /^Schedule$/ },
  { path: "/log", title: /^Log$/ },
  { path: "/stats", title: /^Stats$/ },
  { path: "/active-programs", title: /^Active Programs$/ },
  { path: "/feed", title: /^Feed$/ },
  { path: "/discover", title: /^Discover$/ },
  { path: "/workspace", title: /^Workspace$/ },
  { path: "/library", title: /^Library$/ },
  { path: "/starred", title: /^Starred$/ },
];

test.beforeAll(() => {
  // Clear the Laravel rate-limit + session cache so repeat local runs
  // start from a clean slate (same pattern as smoke.spec.ts). The auth
  // throttle is IP-keyed; prior run login churn bleeds into this one.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort — local-only; CI runner resets containers between runs.
  }
});

async function loadPage(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page
    .locator(".page-header .page-header-title")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
}

test("<PageHeader /> renders on every (app) page with info-popover + mobile stacking", async ({
  page,
}) => {
  test.setTimeout(180_000);

  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  // 1) Every major (app) page renders the canonical .page-header block.
  for (const { path, title } of PAGES_WITH_HEADER) {
    await loadPage(page, path);
    const heading = page.locator(".page-header .page-header-title").first();
    await expect(heading, `${path}: page-header-title should render`).toHaveText(
      title,
    );
    // Legacy inline `<p class="page-header-description">` must be gone.
    const legacyDescription = page.locator(
      ".page-header .page-header-description",
    );
    expect(
      await legacyDescription.count(),
      `${path}: legacy inline description <p> should not be rendered inside .page-header`,
    ).toBe(0);
  }

  // 2) A page with a description exposes the info-popover trigger and
  //    the aria-expanded state flips on click + Escape closes.
  await loadPage(page, "/schedule");
  const trigger = page.locator(".page-header .info-popover-trigger").first();
  await expect(trigger).toBeVisible();
  expect(await trigger.getAttribute("aria-expanded")).toBe("false");
  await trigger.click();
  expect(await trigger.getAttribute("aria-expanded")).toBe("true");
  const card = page.locator(".page-header .info-popover-card").first();
  expect(await card.getAttribute("data-open")).toBe("true");
  await page.keyboard.press("Escape");
  expect(await trigger.getAttribute("aria-expanded")).toBe("false");

  // 3) Phase 23 (MT-80): every page stacks header → column at the
  //    same breakpoint. The landed breakpoint is 930 px (the minimum
  //    value where /active-programs — worst-case "Active Programs"
  //    title + two actions — stays on one line in row-mode). At 920
  //    viewport the header is column and title is one line.
  await page.setViewportSize({ width: 920, height: 900 });
  await loadPage(page, "/active-programs");
  const stacked = await page
    .locator(".page-header")
    .first()
    .evaluate((h) => {
      const t = h.querySelector(".page-header-title") as HTMLElement;
      const cs = window.getComputedStyle(h);
      return {
        flex: cs.flexDirection,
        titleHeight: t.getBoundingClientRect().height,
        lineHeight: parseFloat(window.getComputedStyle(t).lineHeight),
      };
    });
  expect(
    stacked.flex,
    "/active-programs @ 920px: .page-header should stack (flex-direction: column)",
  ).toBe("column");
  expect(
    stacked.titleHeight,
    `/active-programs @ 920px: title should be one line (got ${stacked.titleHeight} vs line-height ${stacked.lineHeight})`,
  ).toBeLessThanOrEqual(stacked.lineHeight + 2);

  // 4) Mobile viewport stacks the right-slot full-width + splits 2-action row 50/50.
  await page.setViewportSize({ width: 375, height: 812 });
  // /active-programs has exactly 2 actions — View Schedule + Activate Program.
  await loadPage(page, "/active-programs");
  const widths = await page
    .locator(".page-header .page-header-right")
    .first()
    .evaluate((row) => {
      const containerWidth = (
        row.closest(".page-header") as HTMLElement
      ).getBoundingClientRect().width;
      const actions = row.querySelector(
        ".page-header-actions",
      ) as HTMLElement | null;
      const actionChildren = actions
        ? Array.from(actions.children).map(
            (el) => (el as HTMLElement).getBoundingClientRect().width,
          )
        : [];
      return {
        containerWidth,
        rightSlotWidth: (row as HTMLElement).getBoundingClientRect().width,
        actionChildren,
      };
    });

  // Right-slot spans the header container width (flex-direction column on mobile).
  expect(
    Math.abs(widths.rightSlotWidth - widths.containerWidth),
    `right-slot should span the page-header container (slot=${widths.rightSlotWidth}, full=${widths.containerWidth})`,
  ).toBeLessThanOrEqual(2);
  // Two action children, each ~half of the action-row width (50/50 split).
  expect(widths.actionChildren.length).toBe(2);
  const [first, second] = widths.actionChildren;
  expect(
    Math.abs(first - second),
    `2-action row children should be equal width (got ${first} vs ${second})`,
  ).toBeLessThanOrEqual(2);

  await apiLogout(page);
});
