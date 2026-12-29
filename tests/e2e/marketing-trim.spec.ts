import { test, expect } from "@playwright/test";

/**
 * UI Polish Phase 43 + 44 regression tests — marketing trim (MT-121 /
 * MT-122 / MT-125 / MT-127) + XL button variants (MT-123 / MT-126).
 *
 * Locks in the structural deletions on the home page + the single-tier
 * shape of the pricing page so a future refactor cannot silently bring
 * back the stats band, avatar stack, testimonials, or the multi-tier
 * pricing grid. Phase 44 adds the hero + bottom-CTA button-height
 * pair test.
 */

test.describe("Marketing trim (Phase 43 + 44)", () => {
  test("home page has no stats-bar, hero-social-proof, or testimonials section (MT-121 / MT-122 / MT-125)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.waitForSelector(".hero");

    await expect(page.locator(".stats-bar")).toHaveCount(0);
    await expect(page.locator(".hero-social-proof")).toHaveCount(0);
    await expect(page.locator(".testimonials-section")).toHaveCount(0);
    await expect(page.locator(".avatar-stack")).toHaveCount(0);

    // Band re-alternation check: after stats-bar + testimonials are
    // gone, the CSS rule for .cta-section must resolve to band B
    // (var(--bg)) so the pattern stays features(B) → planner(A) →
    // cta(B). Reading computed background as rgb(20, 20, 22) — the
    // dark-mode --bg token — is the assertion.
    const bg = await page.evaluate(
      () => getComputedStyle(document.querySelector(".cta-section")!).backgroundColor,
    );
    expect(bg).toBe("rgb(20, 20, 22)");
  });

  test("hero + bottom CTA buttons render uniform 54 px heights (MT-123 / MT-126 / Phase 44)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.waitForSelector(".hero-ctas");

    // Hero primary (Create Free Account) + hero ghost (See How It
    // Works) must share the same 54 px height. Ghost was 40 px before
    // Phase 44 because `.btn-ghost` inherited the base 40 px button
    // height; the fix adds `.btn-ghost-xl` pinning 54 px to align
    // with the `.btn-primary-xl` on the same row.
    const heroHeights = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".hero-ctas > a")).map(
        (a) => a.getBoundingClientRect().height,
      ),
    );
    expect(heroHeights).toHaveLength(2);
    for (const h of heroHeights) {
      expect(Math.round(h)).toBe(54);
    }

    // Bottom CTA ("Create Free Account" + "View Pricing") must match
    // as a pair too — MT-126 is the same root cause as MT-123.
    const ctaHeights = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(".cta-section .cta-inner > div > a"),
      ).map((a) => a.getBoundingClientRect().height),
    );
    expect(ctaHeights).toHaveLength(2);
    for (const h of ctaHeights) {
      expect(Math.round(h)).toBe(54);
    }
  });

  test("pricing page renders a single centred card with the currently-free sub (MT-127)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/pricing");
    await page.waitForSelector(".pricing-card");

    await expect(page.locator(".pricing-card")).toHaveCount(1);
    await expect(page.locator(".pricing-badge")).toHaveCount(0);
    await expect(page.locator(".pricing-card-featured")).toHaveCount(0);

    const sub = page.locator(".page-sub");
    await expect(sub).toContainText("currently completely free");

    // Card sits centred inside its parent `.section-inner` (margin: 0
    // auto on .pricing-grid). Measure against the inner width instead
    // of the viewport so the global scrollbar-gutter reservation
    // doesn't skew the diff — on 1440×900 with scrollbar-gutter
    // enabled, window.innerWidth still counts the reserved 10 px but
    // the card is only centred within the layout column.
    const { gridLeft, gridWidth, sectionLeft, sectionInnerWidth } = await page.evaluate(() => {
      const grid = document.querySelector(".pricing-grid") as HTMLElement;
      const section = grid.closest(".section-inner") as HTMLElement;
      const gridRect = grid.getBoundingClientRect();
      const sectionRect = section.getBoundingClientRect();
      return {
        gridLeft: gridRect.left,
        gridWidth: gridRect.width,
        sectionLeft: sectionRect.left,
        sectionInnerWidth: sectionRect.width,
      };
    });
    const leftGap = gridLeft - sectionLeft;
    const rightGap = sectionInnerWidth - (gridLeft - sectionLeft) - gridWidth;
    expect(Math.abs(leftGap - rightGap)).toBeLessThan(2);
    expect(gridWidth).toBeLessThanOrEqual(420);
  });
});
