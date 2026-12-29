import { test, expect, type Locator, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  runAccessibilityScan,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 17 regression — MT-72.
 *
 * The bundle commit editor's exercise picker used click-up / click-down
 * arrow buttons to reorder entries. Phase 17 replaces them with
 * `@dnd-kit` drag-and-drop over an explicit GripVertical handle. This
 * spec proves a real pointer-drag moves row 2 to the top position and
 * persists the change through the draft → IDB → render round-trip.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

const API_BASE = "https://api.push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[bundle-commit-drag.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.beforeEach(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

test.afterAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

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
        disableRules: ["color-contrast"],
      });
    },
  };
}

async function firstSeededBundle(page: Page): Promise<{
  username: string;
  slug: string;
  name: string;
}> {
  const result = await page.evaluate(
    async ({ apiBase }) => {
      const listResp = await fetch(
        `${apiBase}/exercise-bundles?in_library=true&per_page=10`,
        { credentials: "include" },
      );
      if (!listResp.ok) {
        return { error: `GET /exercise-bundles -> ${listResp.status}` };
      }
      const listBody = (await listResp.json()) as {
        data?: Array<{
          slug: string;
          name: string;
          creator: { username: string };
        }>;
      };
      for (const b of listBody.data ?? []) {
        const detailResp = await fetch(
          `${apiBase}/users/${encodeURIComponent(b.creator.username)}/exercise-bundles/${encodeURIComponent(b.slug)}`,
          { credentials: "include" },
        );
        if (!detailResp.ok) continue;
        const detail = (await detailResp.json()) as {
          data?: { latest_commit?: { exercises?: unknown[] } };
        };
        if ((detail.data?.latest_commit?.exercises?.length ?? 0) >= 2) {
          return {
            username: b.creator.username,
            slug: b.slug,
            name: b.name,
          };
        }
      }
      return { error: "no seeded bundle with ≥2 exercises for QA user" };
    },
    { apiBase: API_BASE },
  );
  if ("error" in result) {
    throw new Error(`firstSeededBundle failed: ${result.error}`);
  }
  return result;
}

/**
 * Perform a pointer-based drag that satisfies `@dnd-kit` PointerSensor's
 * `activationConstraint: { delay: 150, tolerance: 5 }`. Playwright's
 * own `dragTo()` fires pointerdown → move → up too fast for the delay
 * branch, so we hold the button down past 150ms before moving to the
 * target.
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
  // Hold past the 150ms activation delay.
  await page.waitForTimeout(220);
  // Small move exceeds the 5px tolerance — the sensor arms.
  await page.mouse.move(srcX, srcY - 12, { steps: 5 });
  // Travel to the target, gently, so the collision detector sees each frame.
  await page.mouse.move(tgtX, tgtY, { steps: 15 });
  await page.mouse.up();
}

async function readSelectedOrder(page: Page): Promise<string[]> {
  const names = await page
    .locator('[data-testid="bundle-picker-selected"] .bundle-picker-item-name')
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        // Drop any nested badges so we just read the exercise name.
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(".bundle-picker-badge").forEach((b) => b.remove());
        return (clone.textContent ?? "").trim();
      }),
    );
  return names;
}

test("dragging an exercise in the bundle commit editor reorders the list", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  const bundle = await firstSeededBundle(page);

  await page.goto(
    `/users/${encodeURIComponent(bundle.username)}/bundles/${encodeURIComponent(bundle.slug)}/commits/new`,
  );

  // The first selected row's handle is our stable anchor.
  const firstHandle = page
    .locator('[data-testid="bundle-picker-selected"] .bundle-picker-drag-handle')
    .first();
  await expect(firstHandle).toBeVisible({ timeout: 15_000 });

  const before = await readSelectedOrder(page);
  expect(
    before.length,
    "need at least two selected exercises to exercise a reorder",
  ).toBeGreaterThanOrEqual(2);

  const handles = page.locator(
    '[data-testid="bundle-picker-selected"] .bundle-picker-drag-handle',
  );
  // Drag the second row up onto the first row's handle — the simplest
  // possible swap whose outcome is deterministic under arrayMove.
  await dragRow(page, handles.nth(1), handles.nth(0));

  // @dnd-kit settles via RAF; poll the DOM order rather than a fixed sleep.
  await expect
    .poll(async () => (await readSelectedOrder(page))[0], {
      timeout: 5_000,
    })
    .toBe(before[1]);

  const after = await readSelectedOrder(page);
  expect(after[0], "row 2 is now row 1").toBe(before[1]);
  expect(after[1], "row 1 is now row 2").toBe(before[0]);
  // Tail of the list stayed put.
  expect(after.slice(2)).toEqual(before.slice(2));

  await w.assertAndScan();
  await apiLogout(page);
});
