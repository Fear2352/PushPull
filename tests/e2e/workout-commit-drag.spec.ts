import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 18 regression — MT-69.
 *
 * The workout block editor shipped Phase 14 with a broken drag layer:
 *   - cross-parent drag silently lost the source item when the source's
 *     removal shifted the target's blockPath (e.g. root block → sibling
 *     root block's items)
 *   - dropping back on the origin's own slot (or the immediately
 *     adjacent sibling) could lose the item for the same reason
 *
 * Phase 18.1 adds `adjustDropTargetAfterRemoval` + `isDropOnSourcePosition`
 * in `blockTree.ts`. This spec exercises a real pointer-drag end-to-end
 * to guard against regressions.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

const API_BASE = "https://api.push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    stop() {
      stopServerWatch();
      stopConsoleWatch();
    },
  };
}

async function firstWorkoutWithTwoBlocks(
  page: Page,
): Promise<{ username: string; slug: string; name: string }> {
  const result = await page.evaluate(
    async ({ apiBase }) => {
      const listResp = await fetch(
        `${apiBase}/workouts?in_library=true&per_page=20`,
        { credentials: "include" },
      );
      if (!listResp.ok) {
        return { error: `GET /workouts -> ${listResp.status}` };
      }
      const body = (await listResp.json()) as {
        data?: Array<{
          slug: string;
          name: string;
          creator: { username: string };
        }>;
      };
      for (const w of body.data ?? []) {
        const detailResp = await fetch(
          `${apiBase}/users/${encodeURIComponent(w.creator.username)}/workouts/${encodeURIComponent(w.slug)}`,
          { credentials: "include" },
        );
        if (!detailResp.ok) continue;
        const detail = (await detailResp.json()) as {
          data?: { latest_commit?: { blocks?: unknown[] } };
        };
        if ((detail.data?.latest_commit?.blocks?.length ?? 0) >= 2) {
          return { username: w.creator.username, slug: w.slug, name: w.name };
        }
      }
      return { error: "no seeded workout with >=2 blocks for QA user" };
    },
    { apiBase: API_BASE },
  );
  if ("error" in result) {
    throw new Error(`firstWorkoutWithTwoBlocks failed: ${result.error}`);
  }
  return result;
}

/**
 * Pointer drag that satisfies `@dnd-kit` PointerSensor's
 * `activationConstraint: { distance: 6 }` (workout block builder).
 * Playwright's built-in `dragTo` fires down→move→up in one frame,
 * which fails the distance gate; we move past the threshold in
 * multiple small steps before travelling to the target.
 */
async function dragRow(
  page: Page,
  source: Locator,
  target: Locator,
): Promise<void> {
  const srcBox = await source.boundingBox();
  const tgtBox = await target.boundingBox();
  if (!srcBox || !tgtBox) {
    throw new Error("drag source / target had no bounding box");
  }
  const srcX = srcBox.x + srcBox.width / 2;
  const srcY = srcBox.y + srcBox.height / 2;
  const tgtX = tgtBox.x + tgtBox.width / 2;
  const tgtY = tgtBox.y + tgtBox.height / 2;

  await page.mouse.move(srcX, srcY);
  await page.mouse.down();
  // Exceed the 6px activation distance in small increments so the
  // PointerSensor arms before the travel leg.
  await page.mouse.move(srcX, srcY + 10, { steps: 4 });
  await page.mouse.move(tgtX, tgtY, { steps: 20 });
  await page.mouse.up();
}

/**
 * Fingerprint each top-level block by its (sets, rest) pair — the
 * position-based "Block N" label would re-number after a reorder, so
 * it can't be used to verify a move. Sets + rest are content-carrying
 * and unique enough in the seed data to pin identity across the
 * reorder. Seconds are read from the sibling "Rest (s)" input.
 */
async function readBlockFingerprints(page: Page): Promise<string[]> {
  return page
    .locator(".block-builder-list > .block-builder-block")
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const sets =
          (el.querySelector('input[aria-label$="sets"]') as HTMLInputElement)
            ?.value ?? "?";
        const rest =
          (
            el.querySelector(
              'input[aria-label$="rest seconds"]',
            ) as HTMLInputElement
          )?.value ?? "?";
        return `sets=${sets}/rest=${rest}`;
      }),
    );
}

test("dragging a workout block to a new root position reorders cleanly", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  const workout = await firstWorkoutWithTwoBlocks(page);

  await page.goto(
    `/users/${encodeURIComponent(workout.username)}/workouts/${encodeURIComponent(workout.slug)}/commits/new`,
  );

  const firstBlock = page.locator(".block-builder-list > .block-builder-block").first();
  await expect(firstBlock).toBeVisible({ timeout: 15_000 });

  const before = await readBlockFingerprints(page);
  expect(before.length, "need at least two top-level blocks").toBeGreaterThanOrEqual(2);
  // Seed data has distinct (sets, rest) pairs per block — if that ever
  // changes the test can't distinguish identity, so fail fast.
  expect(
    before[0] !== before[1],
    `fingerprint collision between block 1 and block 2: ${before[0]}`,
  ).toBe(true);

  const handles = page.locator(
    ".block-builder-list > .block-builder-block > .block-builder-block-header .block-builder-drag-handle",
  );
  // Drag block 2's handle up onto block 1's handle — the simplest
  // deterministic arrayMove swap. `item::1` → `over = item::0`
  // resolves to `{kind: "root", index: 0}` so block 2 lands at root[0].
  await dragRow(page, handles.nth(1), handles.nth(0));

  // @dnd-kit settles via RAF; poll rather than sleep.
  await expect
    .poll(async () => (await readBlockFingerprints(page))[0], {
      timeout: 5_000,
    })
    .toBe(before[1]);

  const after = await readBlockFingerprints(page);
  expect(after[0], "block 2 is now at position 0").toBe(before[1]);
  expect(after[1], "block 1 is now at position 1").toBe(before[0]);
  expect(after.slice(2)).toEqual(before.slice(2));

  w.stop();
  await apiLogout(page);
});

test("dragging an exercise from block A into block B (cross-parent) moves it cleanly", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  const workout = await firstWorkoutWithTwoBlocks(page);

  await page.goto(
    `/users/${encodeURIComponent(workout.username)}/workouts/${encodeURIComponent(workout.slug)}/commits/new`,
  );

  const firstBlock = page
    .locator(".block-builder-list > .block-builder-block")
    .first();
  await expect(firstBlock).toBeVisible({ timeout: 15_000 });

  // Collect exercise names per top-level block BEFORE the drag.
  const before = await page
    .locator(".block-builder-list > .block-builder-block")
    .evaluateAll((nodes) =>
      nodes.map((block) =>
        Array.from(
          block.querySelectorAll(
            ":scope > .block-builder-items > .block-builder-exercise .bundle-picker-item-name",
          ),
        ).map((el) => {
          const clone = el.cloneNode(true) as HTMLElement;
          clone
            .querySelectorAll(".bundle-picker-badge")
            .forEach((b) => b.remove());
          return (clone.textContent ?? "").trim();
        }),
      ),
    );
  // Seeded data: block 1 and block 2 both have at least one exercise each.
  expect(
    before.length,
    "need at least two top-level blocks",
  ).toBeGreaterThanOrEqual(2);
  expect(
    before[0].length,
    "need at least one exercise in block 1",
  ).toBeGreaterThanOrEqual(1);
  expect(
    before[1].length,
    "need at least one exercise in block 2",
  ).toBeGreaterThanOrEqual(1);

  const movedExerciseName = before[0][0];

  // Drag block 1's FIRST exercise handle onto block 2's FIRST exercise
  // handle. `item::0/0` → `over = item::1/0` resolves to
  // `{kind: "block-items", blockPath: [1], index: 0}`.
  // Pre-Phase-18 the move silently dropped the item on the floor for
  // the adjacent-root-sibling variant; the regression test goes through
  // the shared `computeDragEndResult` pipeline so the DOM reordering
  // proves the fix end-to-end.
  const sourceHandle = page
    .locator(
      ".block-builder-list > .block-builder-block:nth-child(1) > .block-builder-items > .block-builder-exercise .block-builder-drag-handle",
    )
    .first();
  const targetHandle = page
    .locator(
      ".block-builder-list > .block-builder-block:nth-child(2) > .block-builder-items > .block-builder-exercise .block-builder-drag-handle",
    )
    .first();

  await dragRow(page, sourceHandle, targetHandle);

  // @dnd-kit settles via RAF — poll the DOM until block 2 contains
  // the moved exercise or the timeout trips.
  await expect
    .poll(
      async () => {
        const names = await page
          .locator(
            ".block-builder-list > .block-builder-block:nth-child(2) > .block-builder-items > .block-builder-exercise .bundle-picker-item-name",
          )
          .evaluateAll((nodes) =>
            nodes.map((el) => {
              const clone = el.cloneNode(true) as HTMLElement;
              clone
                .querySelectorAll(".bundle-picker-badge")
                .forEach((b) => b.remove());
              return (clone.textContent ?? "").trim();
            }),
          );
        return names.includes(movedExerciseName);
      },
      { timeout: 5_000 },
    )
    .toBe(true);

  // And the source block should be missing the exercise.
  const block1Names = await page
    .locator(
      ".block-builder-list > .block-builder-block:nth-child(1) > .block-builder-items > .block-builder-exercise .bundle-picker-item-name",
    )
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(".bundle-picker-badge").forEach((b) => b.remove());
        return (clone.textContent ?? "").trim();
      }),
    );
  expect(
    block1Names.includes(movedExerciseName),
    "moved exercise should no longer appear in block 1",
  ).toBe(false);

  w.stop();
  await apiLogout(page);
});
