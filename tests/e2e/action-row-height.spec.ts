import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 15 regression test — uniform action-row button heights.
 *
 * Every detail page (exercise / bundle / workout / program) renders a
 * `.btn-row` below the header with action buttons (Export, Fork, Edit,
 * Contributors, Delete). Before Phase 15 each variant carried its own
 * padding / font-size, producing uneven heights in the same row
 * (MT-55). A single `.btn` base now drives size + shape; variants are
 * color-only.
 *
 * This test navigates to each detail page's action-row and asserts
 * every button is the same height (within 1 px, accounting for
 * subpixel rendering). A hard assertion locks the primitive in — if a
 * future phase adds height back onto a `.btn-primary` variant, this
 * test fails. The sites live under qa-user's seeded assets.
 *
 * `make dev-up` + seeded data required (run `make seed-large-corpus`).
 */

test.describe.configure({ mode: "serial", retries: 0 });

const TYPE_PATHS: ReadonlyArray<{
  label: string;
  listPath: string;
  segment: string;
}> = [
  { label: "exercises", listPath: "/library?types=exercise", segment: "exercises" },
  { label: "bundles", listPath: "/library?types=bundle", segment: "bundles" },
  { label: "workouts", listPath: "/library?types=workout", segment: "workouts" },
  { label: "programs", listPath: "/library?types=program", segment: "programs" },
];

/**
 * Click the first seeded repo card on a library list page and wait for
 * the detail page to load. Returns once the detail page's action row is
 * attached.
 */
async function openFirstRepo(
  page: Page,
  listPath: string,
  segment: string,
): Promise<void> {
  await page.goto(listPath, { waitUntil: "domcontentloaded" });
  // Asset cards render a link whose href matches `/users/{u}/{seg}/{slug}`.
  // The CSS attribute selector excludes `/library/{seg}/new` (starts with
  // `/library`) and the owner-profile link (no `/{seg}/` segment).
  const hrefPattern = new RegExp(`^/users/[^/]+/${segment}/[^/]+$`);
  const urlPattern = new RegExp(`/users/[^/]+/${segment}/[^/?#]+(?:$|\\?|#)`);
  const candidates = page.locator(
    `a[href^="/users/"][href*="/${segment}/"]`,
  );
  await candidates.first().waitFor({ state: "visible", timeout: 15_000 });
  const all = await candidates.all();
  for (const a of all) {
    const h = await a.getAttribute("href");
    if (h && hrefPattern.test(h)) {
      await a.click();
      await page.waitForURL(urlPattern, { timeout: 15_000 });
      await page
        .locator(".btn-row")
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
      return;
    }
  }
  throw new Error(`no seeded ${segment} card found on ${listPath}`);
}

test("action-row buttons share uniform height across detail pages", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  for (const { label, listPath, segment } of TYPE_PATHS) {
    await openFirstRepo(page, listPath, segment);

    // Measure every button / link inside the primary action row. We skip
    // `.btn-row--inline` (the social row of Star + Share) since its
    // children are intentionally smaller pill-style controls.
    const heights = await page
      .locator(".btn-row:not(.btn-row--inline)")
      .first()
      .evaluate((row) => {
        return Array.from(row.children).map(
          (el) => el.getBoundingClientRect().height,
        );
      });

    expect(
      heights.length,
      `${label} detail: action row should have ≥2 buttons`,
    ).toBeGreaterThanOrEqual(2);

    const min = Math.min(...heights);
    const max = Math.max(...heights);
    expect(
      max - min,
      `${label} detail: action-row buttons drift > 1 px (heights=${heights.join(",")})`,
    ).toBeLessThanOrEqual(1);
  }

  await apiLogout(page);
});
