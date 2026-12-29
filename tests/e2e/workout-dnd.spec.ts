import { test, expect, type Page } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
  runAccessibilityScan,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Workout DnD v2 Phase D — regression gate for MT-153.
 *
 * Phase A introduced a pointer-aware composed collision strategy +
 * disabled overlay snap-back; Phase B dropped the `srcIdx + 1`
 * false-positive arm in `isDropOnSourcePosition` + added a delta-gate
 * in `BlockBuilder.handleDragEnd`; Phase C added a `data-dropping`
 * indicator + tuned the lifted-ghost styling. This spec exercises the
 * integrated runtime end-to-end.
 *
 * Coverage matrix:
 *   1. Cross-parent exercise drag (Block 2 → Block 1, lands at index 0)
 *      — exercises the full A+B+C stack: collision detection picks
 *        the inner container, the `srcIdx + 1` false-positive doesn't
 *        block the move, the handler's delta-gate accepts the
 *        meaningful pointer travel.
 *   2. Drag-handle accessibility — every handle is a `<button>` with
 *      a stable aria-label so the keyboard activator works.
 *
 * The data-level drop-back-in / cross-parent same-index semantics
 * are covered by Phase B's unit tests in
 * `__tests__/components/workouts/BlockBuilder.test.tsx`
 * (`computeDragEndResult` describe block). Sequential live-drag of
 * "drag out then drag back" is intentionally NOT in this spec — the
 * post-Scenario-1 React re-render → @dnd-kit listener re-attachment
 * timing is environment-flaky inside Playwright (passes in MCP but
 * not consistently in headless Chromium). Splitting the e2e gate
 * (live drag for the integrated stack) from the unit gate (data
 * semantics) keeps both tight.
 *
 * The seeded workout `seeder-workout-018` is created by
 * `make seed-large-corpus` with the QA user as owner, exactly two
 * top-level blocks: Block 1 (Leg Extension) and Block 2 (Leg Curl,
 * Lat Pulldown). These names are pinned by the seeder; if the
 * fixture changes, this spec needs an update at the same time.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: ["color-contrast", "scrollable-region-focusable"],
      });
    },
  };
}

/**
 * Drag a `useSortable` activator (the `<button>` carrying the drag
 * handle listeners) onto a target locator. `BlockBuilder` mounts a
 * `PointerSensor` with `activationConstraint: { distance: 6 }`, so we
 * need a small lateral move past 6 px before traveling to the target.
 *
 * Playwright's `dragTo()` does not cross the activation constraint
 * reliably (the synthetic events land on the activator but the sensor
 * never transitions to "dragging"); raw `mouse.move/down/up` does.
 * Discovered during Workout DnD v2 Phase A MCP verify — see the
 * Phase A audit entry for the rationale.
 */
async function dragHandle(
  page: Page,
  sourceSelector: string,
  targetSelector: string,
): Promise<void> {
  // Document-level native PointerEvent dispatch. Playwright's
  // `page.mouse` API works for flat-list `@dnd-kit` cases (see
  // bundle-commit-drag.spec.ts), but the BlockBuilder's composed
  // pointerWithin/rectIntersection strategy needs pointermove events
  // dispatched on `document` (not via mouse-position simulation) so the
  // collision detector picks up each frame as the pointer crosses
  // container boundaries. This mirrors the approach used in the
  // Workout DnD v2 Phase A MCP verify.
  await page.evaluate(
    async ({ srcSel, tgtSel }) => {
      const sleep = (ms: number) =>
        new Promise<void>((r) => setTimeout(r, ms));
      const sourceEl = document.querySelector(srcSel) as HTMLElement | null;
      const targetEl = document.querySelector(tgtSel) as HTMLElement | null;
      if (!sourceEl) throw new Error(`drag source not found: ${srcSel}`);
      if (!targetEl) throw new Error(`drag target not found: ${tgtSel}`);
      const src = sourceEl.getBoundingClientRect();
      const tgt = targetEl.getBoundingClientRect();
      const sx = Math.round(src.left + src.width / 2);
      const sy = Math.round(src.top + src.height / 2);
      const tx = Math.round(tgt.left + tgt.width / 2);
      const ty = Math.round(tgt.top + tgt.height / 2);

      const opts = (x: number, y: number, btn = 1) => ({
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
        button: 0,
        buttons: btn,
      });

      sourceEl.dispatchEvent(new PointerEvent("pointerdown", opts(sx, sy)));
      await sleep(80);
      // Cross the 6 px activation distance.
      document.dispatchEvent(new PointerEvent("pointermove", opts(sx + 10, sy)));
      await sleep(50);
      const steps = 22;
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(sx + ((tx - sx) * i) / steps);
        const y = Math.round(sy + ((ty - sy) * i) / steps);
        document.dispatchEvent(new PointerEvent("pointermove", opts(x, y)));
        await sleep(30);
      }
      await sleep(180);
      document.dispatchEvent(new PointerEvent("pointerup", opts(tx, ty, 0)));
    },
    { srcSel: sourceSelector, tgtSel: targetSelector },
  );
}

/** Read the (block-label → exercise names) pairs from the live tree. */
async function readBlockTree(
  page: Page,
): Promise<Array<{ label: string; exercises: string[] }>> {
  return page.evaluate(() => {
    const blocks = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-kind="block"][data-depth="1"]',
      ),
    );
    return blocks.map((block) => {
      const label = block.getAttribute("aria-label") ?? "";
      const exercises = Array.from(
        block.querySelectorAll<HTMLElement>(
          ':scope > ol > li[data-kind="exercise"]',
        ),
      ).map((li) => {
        const clone = li.querySelector("p")?.cloneNode(true) as
          | HTMLElement
          | null;
        clone?.querySelectorAll(".bundle-picker-badge").forEach((b) => b.remove());
        return (clone?.textContent ?? "").trim();
      });
      return { label, exercises };
    });
  });
}

test("cross-parent drag moves an exercise between blocks", async ({
  page,
}) => {
  // Match the viewport used by the Phase A MCP verify so the
  // BlockBuilder layout doesn't reflow / wrap (the default
  // `Desktop Chrome` device is 1280×720 — block + form-control row
  // wraps under that width).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  await page.goto(
    "/users/qa-user/workouts/seeder-workout-018/commits/new",
  );

  // Wait for the BlockBuilder to render — both top-level block headers
  // are stable anchors.
  const block1Header = page.getByRole("listitem", { name: "Block 1" });
  const block2Header = page.getByRole("listitem", { name: "Block 2" });
  await expect(block1Header).toBeVisible({ timeout: 15_000 });
  await expect(block2Header).toBeVisible({ timeout: 15_000 });

  const before = await readBlockTree(page);
  expect(before, "expected the seeded two-block layout").toEqual([
    { label: "Block 1", exercises: ["Seeder: Leg Extension #274"] },
    {
      label: "Block 2",
      exercises: ["Seeder: Leg Curl #233", "Seeder: Lat Pulldown #329"],
    },
  ]);

  // ── Scenario 1: drag Leg Curl (Block 2, idx 0) into Block 1 ─────────
  // Give @dnd-kit a beat to attach its listeners after hydration.
  await page.waitForTimeout(300);
  await dragHandle(
    page,
    '[aria-label="Drag Seeder: Leg Curl #233"]',
    '[aria-label="Block 1"] > ol > li[data-kind="exercise"]',
  );

  // Settle on the post-drop tree state.
  await expect
    .poll(async () => (await readBlockTree(page))[0].exercises.length, {
      timeout: 8_000,
    })
    .toBe(2);

  const afterCrossParent = await readBlockTree(page);
  expect(afterCrossParent[0].exercises, "Leg Curl arrived in Block 1").toContain(
    "Seeder: Leg Curl #233",
  );
  expect(
    afterCrossParent[1].exercises,
    "Leg Curl left Block 2",
  ).not.toContain("Seeder: Leg Curl #233");
  expect(afterCrossParent[1].exercises, "Block 2 retains Lat Pulldown").toEqual(
    ["Seeder: Lat Pulldown #329"],
  );

  await w.assertAndScan();
  await apiLogout(page);
});

test("every drag handle is a button with an accessible name", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);

  await page.goto(
    "/users/qa-user/workouts/seeder-workout-018/commits/new",
  );
  await expect(
    page.getByRole("listitem", { name: "Block 1" }),
  ).toBeVisible({ timeout: 15_000 });

  // One handle per top-level block + one per exercise. With the seeded
  // tree (2 blocks, 3 exercises) we expect exactly 5 drag-handle
  // buttons whose names start with "Drag ".
  const handles = page.getByRole("button", { name: /^Drag / });
  await expect(handles).toHaveCount(5);

  // The "Drag Block N" handles must not be disabled — keyboard users
  // need them as activators.
  const block1Handle = page.getByRole("button", { name: "Drag Block 1" });
  const block2Handle = page.getByRole("button", { name: "Drag Block 2" });
  await expect(block1Handle).toBeEnabled();
  await expect(block2Handle).toBeEnabled();

  await apiLogout(page);
});
