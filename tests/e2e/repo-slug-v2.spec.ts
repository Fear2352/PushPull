import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * Repo Slug v2 — UI Polish Phase 49 regression spec.
 *
 * Locks the post-Phase-49 layout for `/users/:username/{type}/:slug`:
 *
 * - **Below-title left-aligned action rows** (was: git-style right-rail
 *   button cluster). The new shape is title row → primary action row
 *   (asset action + Star + Share + Fork) → secondary action row
 *   (overflow `…` menu) → meta row (commit selector).
 * - **Right-rail collapse moved 768 → 1024.** The About card sits
 *   beside the content at ≥ 1024 px and stacks below the tab panel at
 *   ≤ 1023 px. Closes MT-143 (~1000 px commit-info jam) since at the
 *   squeeze band (800–1023) the main column now claims the full width.
 * - **Per-asset primary action.** Workouts show `Start log`. Programs
 *   show `Activate Program` (closes MT-136 — surfaces the activation
 *   affordance on the program detail page itself, no longer reachable
 *   only from `/active-programs`). Bundles + Exercises don't carry a
 *   designated primary action (no clear "do something with this"
 *   verb until a future "Use in workout" / "Add to library" feature
 *   lands); Star + Share + Fork form the visible row 1.
 * - **No h-scroll** at 1440 / 800 / 375 across all four asset types
 *   (closes the MT-145 regression family).
 *
 * Supersedes `repo-slug-redesign.spec.ts` at the per-spec level. The
 * older spec is retained — adapted to the new locators — until Phase 49
 * verify confirms the new layout in prod.
 *
 * Requires `make dev-up` + seeded corpus (`make seed-large-corpus`).
 */

test.describe.configure({ mode: "serial", retries: 0 });

type AssetType = "exercises" | "bundles" | "workouts" | "programs";

const SLUG_PATHS: Record<AssetType, string> = {
  exercises: "qa-user/exercises/seeder-leg-extension-274",
  bundles: "qa-user/bundles/seeder-bundle-050",
  workouts: "qa-user/workouts/seeder-workout-018",
  programs: "qa-user/programs/seeder-program-049",
};

async function gotoSlug(page: Page, type: AssetType): Promise<void> {
  await page.goto(`/users/${SLUG_PATHS[type]}`, {
    waitUntil: "domcontentloaded",
  });
  // Ensure the new header structure has hydrated before assertions run.
  await page.locator(".repo-detail-action-row-primary").first().waitFor();
}

test("Phase 49 layout: title row + below-title action rows + right-rail collapse", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  for (const type of ["workouts", "programs", "bundles", "exercises"] as const) {
    // ── 1440 desktop ─────────────────────────────────────────────────
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoSlug(page, type);

    const title = page.locator(".repo-detail-title").first();
    const primaryRow = page.locator(".repo-detail-action-row-primary").first();
    const secondaryRow = page
      .locator(".repo-detail-action-row-secondary")
      .first();

    await expect(title, `${type} @1440: title visible`).toBeVisible();
    await expect(
      primaryRow,
      `${type} @1440: primary action row visible`,
    ).toBeVisible();
    await expect(
      secondaryRow,
      `${type} @1440: secondary action row visible`,
    ).toBeVisible();

    // Title row sits ABOVE primary action row (top-coord assertion).
    const { titleTop, primaryTop, secondaryTop } = await page.evaluate(() => {
      const t = document
        .querySelector<HTMLElement>(".repo-detail-title")!
        .getBoundingClientRect();
      const p = document
        .querySelector<HTMLElement>(".repo-detail-action-row-primary")!
        .getBoundingClientRect();
      const s = document
        .querySelector<HTMLElement>(".repo-detail-action-row-secondary")!
        .getBoundingClientRect();
      return { titleTop: t.top, primaryTop: p.top, secondaryTop: s.top };
    });
    expect(
      primaryTop,
      `${type} @1440: primary row below title`,
    ).toBeGreaterThan(titleTop);
    expect(
      secondaryTop,
      `${type} @1440: secondary row below primary row`,
    ).toBeGreaterThan(primaryTop);

    // Action buttons left-aligned: primary row's left edge should be
    // tightly grouped with the title's left edge (within 8 px tolerance).
    const { titleLeft, primaryLeft } = await page.evaluate(() => {
      const t = document
        .querySelector<HTMLElement>(".repo-detail-title")!
        .getBoundingClientRect();
      const p = document
        .querySelector<HTMLElement>(".repo-detail-action-row-primary")!
        .getBoundingClientRect();
      return { titleLeft: t.left, primaryLeft: p.left };
    });
    expect(
      Math.abs(titleLeft - primaryLeft),
      `${type} @1440: primary row left-aligned with title (Δ ${Math.abs(
        titleLeft - primaryLeft,
      )} px)`,
    ).toBeLessThanOrEqual(8);

    // Action buttons NEVER inside the about-card's vertical band on
    // asset types that mount it (workouts/programs/bundles). The
    // exercise page uses a single-column layout — about card sits below
    // muscles, no right-rail collision possible.
    if (type !== "exercises") {
      const aside = page.locator(".repo-about-card").first();
      await expect(aside, `${type} @1440: about card visible`).toBeVisible();
      const overlap = await page.evaluate(() => {
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>(".repo-detail-action-row"),
        );
        const aside = document.querySelector<HTMLElement>(".repo-about-card");
        if (!aside || rows.length === 0) return null;
        const a = aside.getBoundingClientRect();
        const offending = rows.filter((row) => {
          const r = row.getBoundingClientRect();
          return r.right > a.left && r.left < a.right;
        });
        return { offendingCount: offending.length, asideLeft: a.left };
      });
      expect(
        overlap?.offendingCount,
        `${type} @1440: no action row overlaps about-card horizontally`,
      ).toBe(0);
    }

    // Per-asset primary action labelling.
    if (type === "workouts") {
      await expect(
        page.getByTestId("workout-start-log"),
        "workouts @1440: Start log primary",
      ).toBeVisible();
    }
    if (type === "programs") {
      await expect(
        page.getByTestId("program-activate"),
        "programs @1440: Activate Program primary",
      ).toBeVisible();
    }

    // ── 800 desktop (MT-145 reproduction band) ───────────────────────
    await page.setViewportSize({ width: 800, height: 900 });
    await gotoSlug(page, type);

    // No h-scroll at squeeze band — the right-rail collapse at <1024
    // gives the main column the full available width.
    const { scrollW800, clientW800 } = await page.evaluate(() => ({
      scrollW800: document.documentElement.scrollWidth,
      clientW800: document.documentElement.clientWidth,
    }));
    expect(
      scrollW800,
      `${type} @800: no h-scroll (scrollW ${scrollW800} vs clientW ${clientW800})`,
    ).toBeLessThanOrEqual(clientW800);

    // Action rows still left-aligned at 800 (not jammed against any
    // surviving right-side element).
    const primaryLeft800 = await page.evaluate(
      () =>
        document
          .querySelector<HTMLElement>(".repo-detail-action-row-primary")!
          .getBoundingClientRect().left,
    );
    const titleLeft800 = await page.evaluate(
      () =>
        document
          .querySelector<HTMLElement>(".repo-detail-title")!
          .getBoundingClientRect().left,
    );
    expect(
      Math.abs(titleLeft800 - primaryLeft800),
      `${type} @800: primary row still left-aligned`,
    ).toBeLessThanOrEqual(8);

    // ── 375 phone ────────────────────────────────────────────────────
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoSlug(page, type);

    // Aside (when present) drops below the tab panel — confirmed by
    // grid-area resolution: at <1024 the grid stacks `header tabs panel
    // about` so .repo-about-card sits below .repo-tab-panel by top-y.
    if (type !== "exercises") {
      const positions = await page.evaluate(() => {
        const aside = document.querySelector<HTMLElement>(".repo-about-card");
        const panel = document.querySelector<HTMLElement>(".repo-tab-panel");
        return {
          asideTop: aside?.getBoundingClientRect().top ?? null,
          panelTop: panel?.getBoundingClientRect().top ?? null,
        };
      });
      if (positions.asideTop !== null && positions.panelTop !== null) {
        expect(
          positions.asideTop,
          `${type} @375: about card below tab panel`,
        ).toBeGreaterThanOrEqual(positions.panelTop);
      }
    }

    // No h-scroll on phone.
    const { scrollW375, clientW375 } = await page.evaluate(() => ({
      scrollW375: document.documentElement.scrollWidth,
      clientW375: document.documentElement.clientWidth,
    }));
    expect(
      scrollW375,
      `${type} @375: no h-scroll (scrollW ${scrollW375} vs clientW ${clientW375})`,
    ).toBeLessThanOrEqual(clientW375);
  }
});
