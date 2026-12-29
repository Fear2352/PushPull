import { test, expect } from "@playwright/test";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 61 — closes MT-177 (post-Save metadata redirect to
 * detail page renders "No commit loaded.").
 *
 * Pre-fix: the program / workout / bundle edit pages each ran their own
 * `useMutation` whose `onSuccess` called
 * `queryClient.setQueryData([type, username, slug], updated)`, where
 * `updated` is the response from `update{Type}Metadata`. Because that
 * response did not eager-load `latest_commit`, writing it into the cache
 * nulled the cached `program.latest_commit` field. The metadata save
 * then redirected to the detail page, which read the (now-incomplete)
 * cache and rendered `<p class="repo-detail-note">No commit loaded.</p>`.
 *
 * Post-fix: each edit page swaps `setQueryData` for
 * `invalidateQueries({ queryKey: [type, username, slug] })` so the
 * detail page refetches a complete `Program`/`Workout`/`Bundle` body
 * (with `latest_commit`) instead of trusting a partial response. Same
 * fix applied to the `descriptionMutation` so the About panel reflects
 * the new description on the detail page when a user clicks the
 * BackLink after editing.
 *
 * Spec verifies the redirect path on all three asset types in a single
 * test body so we burn one auth-zone token (5 r/m + burst=3) per run —
 * matches the convention from repo-slug-redesign.spec.ts. For each
 * asset type we edit the description, click "Save metadata" (no
 * metadata-field changes), wait for the redirect, and assert the detail
 * page renders the commit content (NOT the "No commit loaded."
 * sentinel) AND the About card description matches the marker we just
 * saved — without a manual reload.
 *
 * Requires `make dev-up` + `make seed-large-corpus`.
 */

type AssetType = "programs" | "workouts" | "bundles";

interface Scenario {
  type: AssetType;
  slug: string;
  textareaSelector: string;
  metadataToast: RegExp;
}

const SCENARIOS: Scenario[] = [
  {
    type: "programs",
    slug: "seeder-program-049",
    textareaSelector: "textarea#program-description",
    metadataToast: /Program metadata updated/i,
  },
  {
    type: "workouts",
    slug: "seeder-workout-018",
    textareaSelector: "textarea#workout-description",
    metadataToast: /Workout metadata updated/i,
  },
  {
    type: "bundles",
    slug: "seeder-bundle-050",
    textareaSelector: "textarea#bundle-description",
    metadataToast: /Bundle metadata updated/i,
  },
];

test("Phase 61: Save description + Save metadata refetch detail page across all three repo types", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  for (const scenario of SCENARIOS) {
    const editUrl = `/users/qa-user/${scenario.type}/${scenario.slug}/edit`;
    const detailPath = `/users/qa-user/${scenario.type}/${scenario.slug}`;

    await page.goto(editUrl, { waitUntil: "domcontentloaded" });

    const metadataSaveBtn = page.getByRole("button", {
      name: "Save metadata",
    });
    await expect(
      metadataSaveBtn,
      `${scenario.type}: Save metadata button visible`,
    ).toBeVisible({ timeout: 10_000 });
    await expect(metadataSaveBtn).toBeEnabled();

    const descriptionTextarea = page.locator(scenario.textareaSelector).first();
    await expect(descriptionTextarea).toBeVisible();
    const originalDescription = await descriptionTextarea.inputValue();

    const marker = `Phase 61 spec — ${scenario.type} refetch ${Date.now()}`;
    await descriptionTextarea.fill(marker);

    // Save the description first — leaves the user on the edit page
    // (no redirect) but exercises the descriptionMutation cache path.
    // Pre-fix it would also overwrite cached latest_commit.
    const descriptionSaveBtn = page.getByRole("button", {
      name: "Save description",
    });
    await descriptionSaveBtn.click();
    await expect(
      page.getByText("Description updated"),
      `${scenario.type}: description toast`,
    ).toBeVisible();

    // Save metadata — triggers `router.push(detailPath)`. Under the
    // pre-fix behaviour the detail page renders "No commit loaded."
    // because `setQueryData` overwrote `latest_commit`.
    await metadataSaveBtn.click();
    await expect(
      page.getByText(scenario.metadataToast),
      `${scenario.type}: metadata toast`,
    ).toBeVisible();

    await page.waitForURL((url) => url.pathname === detailPath, {
      timeout: 10_000,
    });

    // The detail page must NOT render the "No commit loaded." note —
    // that sentinel is the user-visible failure mode of MT-177.
    await expect(
      page
        .locator(".repo-detail-note", { hasText: "No commit loaded." })
        .first(),
      `${scenario.type} detail: 'No commit loaded.' must NOT render`,
    ).toHaveCount(0);

    // Content tab must mount — the post-invalidate refetch resolves and
    // the rendered commit body shows.
    await expect(
      page.locator("#repo-tab-panel-content").first(),
      `${scenario.type} detail: content panel mounted`,
    ).toBeVisible();

    // About card description reflects the marker we just saved — proves
    // the detail page's `getProgram` / `getWorkout` / `getBundle` query
    // ran and the new description landed without a reload.
    const aboutDescription = page.locator(".repo-about-description").first();
    await expect(
      aboutDescription,
      `${scenario.type}: About description reflects marker`,
    ).toContainText(marker, { timeout: 10_000 });

    // Restore the seed corpus to its pre-test state so subsequent specs
    // (and the next CI run) see the original description.
    await page.goto(editUrl, { waitUntil: "domcontentloaded" });
    await expect(metadataSaveBtn).toBeVisible({ timeout: 10_000 });
    await descriptionTextarea.fill(originalDescription);
    await descriptionSaveBtn.click();
    await expect(page.getByText("Description updated")).toBeVisible();
  }
});
