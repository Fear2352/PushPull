import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 16 regression test — uniform page frame across every
 * repo-scoped page.
 *
 * Before Phase 16 the exercise / bundle / workout / program
 * detail / edit / new pages each carried their own wrapper class
 * (`.exercise-detail`, `.repo-detail`, `.exercise-form-page`,
 * `.commit-editor-page`) with bespoke `max-width` values. The result
 * was a visible width drift between the detail page (~880 px) and
 * the edit form (~720 px) and no cap at all on the repo-detail
 * pages. Phase 16 wraps every one of those pages in the shared
 * `.app-page` shell (1200 px, centered).
 *
 * This test navigates to each of the 12 pages (4 detail + 4 edit +
 * 4 new) and asserts the outermost `.app-page` element renders at the
 * same computed width (within 2 px, absorbing the subpixel difference
 * that a vertical scrollbar can introduce). A hard `toBeCloseTo`
 * check locks the shared frame in — if a future phase reintroduces a
 * bespoke width on a repo page, this test fails.
 *
 * Requires `make dev-up` + seeded data (`make seed-large-corpus`).
 */

test.describe.configure({ mode: "serial", retries: 0 });

type RouteSpec = {
  label: string;
  path: string;
};

/**
 * Resolve the seeded route slugs once per run by hitting the library
 * list pages. Deferred to a helper so the test body stays focused on
 * the width invariant.
 */
async function resolveSeededSlugs(
  page: Page,
): Promise<Record<"exercises" | "bundles" | "workouts" | "programs", string>> {
  const slugs: Partial<Record<string, string>> = {};
  for (const segment of ["exercises", "bundles", "workouts", "programs"]) {
    await page.goto(`/library/${segment}`, { waitUntil: "domcontentloaded" });
    const href = await page
      .locator(`a[href^="/users/"][href*="/${segment}/"]`)
      .first()
      .getAttribute("href");
    if (!href) throw new Error(`no seeded ${segment} card available`);
    const m = href.match(new RegExp(`/users/([^/]+)/${segment}/([^/]+)$`));
    if (!m) throw new Error(`seeded ${segment} href did not match: ${href}`);
    slugs[segment] = `${m[1]}/${segment}/${m[2]}`;
  }
  return slugs as Record<
    "exercises" | "bundles" | "workouts" | "programs",
    string
  >;
}

test("every repo-scoped page shares the same `.app-page` frame width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiLoginAsQaUser(page);

  const slugs = await resolveSeededSlugs(page);

  const ROUTES: ReadonlyArray<RouteSpec> = [
    { label: "exercise detail", path: `/users/${slugs.exercises}` },
    { label: "exercise edit", path: `/users/${slugs.exercises}/edit` },
    { label: "exercise new", path: "/library/exercises/new" },
    { label: "bundle detail", path: `/users/${slugs.bundles}` },
    { label: "bundle edit", path: `/users/${slugs.bundles}/edit` },
    { label: "bundle new", path: "/library/bundles/new" },
    { label: "workout detail", path: `/users/${slugs.workouts}` },
    { label: "workout edit", path: `/users/${slugs.workouts}/edit` },
    { label: "workout new", path: "/library/workouts/new" },
    { label: "program detail", path: `/users/${slugs.programs}` },
    { label: "program edit", path: `/users/${slugs.programs}/edit` },
    { label: "program new", path: "/library/programs/new" },
  ];

  const widths: Array<{ label: string; width: number }> = [];
  for (const { label, path } of ROUTES) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const shell = page.locator(".app-page").first();
    await expect(shell, `.app-page wrapper missing on ${path}`).toBeVisible({
      timeout: 15_000,
    });
    const width = await shell.evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    widths.push({ label, width });
  }

  const min = Math.min(...widths.map((w) => w.width));
  const max = Math.max(...widths.map((w) => w.width));
  expect(
    max - min,
    `page frames drift > 2 px: ${widths
      .map((w) => `${w.label}=${w.width}`)
      .join(", ")}`,
  ).toBeLessThanOrEqual(2);

  await apiLogout(page);
});
