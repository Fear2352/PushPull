import { test, expect, type Page } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Regression gate against re-introduction of Merge + Squash UI surfaces
 * — UI Polish Phase 63 (MT-182, also closes MT-154 + MT-156 by feature
 * removal). Backend routes (`/api/.../merge`, `/api/.../squash`) and
 * services stay intact; this spec pins only the FRONTEND surfaces that
 * were stripped.
 *
 * Single-test shape (one login per spec) keeps the spec inside the auth
 * rate limiter (5/min per IP, AppServiceProvider::boot) — same rationale
 * as the Phase 59.Z spec.
 *
 * Invariants pinned:
 *   1. Bundle / Workout / Program Graph tab `<GraphModeSelector>` renders
 *      ONLY View + Compare. No Merge or Squash tab.
 *   2. /workspace renders no "Merge Resolutions" section header.
 *   3. The IDB drafts schema is at version 3 and does not advertise the
 *      `merge-resolution` draft type to the running app (DB_VERSION = 3
 *      in lib/idb/db.ts).
 */

const API_BASE = "https://api.push-pull.dev";

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];
const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

test.describe.configure({ retries: 0 });

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);
  return {
    stop() {
      stopServerWatch();
      stopConsoleWatch();
    },
  };
}

interface RepoFixture {
  username: string;
  slug: string;
}

type LibraryAssetType = "exercise" | "bundle" | "workout" | "program";

/**
 * Pull the first in-library repo of the requested type from the unified
 * `/library` endpoint (post-2026-04-24 library rework — the per-type
 * index routes were retired). Each item is wrapped in a `{type, data}`
 * discriminated-union envelope. Returns username + slug for navigation.
 */
async function firstInLibrary(
  page: Page,
  type: LibraryAssetType,
): Promise<RepoFixture> {
  const result = await page.evaluate(
    async ({ apiBase, type }) => {
      const resp = await fetch(
        `${apiBase}/library?types=${type}&per_page=1`,
        { credentials: "include" },
      );
      if (!resp.ok) {
        return { error: `GET /library?types=${type} -> ${resp.status}` } as const;
      }
      const body = (await resp.json()) as {
        data?: Array<{
          type: string;
          data: { slug: string; creator: { username: string } };
        }>;
      };
      const r = body.data?.[0];
      return r
        ? ({ slug: r.data.slug, username: r.data.creator.username } as const)
        : ({ error: `no in-library ${type}` } as const);
    },
    { apiBase: API_BASE, type },
  );
  if ("error" in result) {
    throw new Error(`firstInLibrary failed: ${result.error}`);
  }
  return result;
}

async function expectViewCompareOnly(page: Page): Promise<void> {
  // GraphModeSelector renders role="tablist" with role="tab" buttons.
  const selector = page.getByRole("tablist", {
    name: /graph interaction mode/i,
  });
  await expect(selector).toBeVisible({ timeout: 10_000 });
  await expect(selector.getByRole("tab", { name: /^view$/i })).toBeVisible();
  await expect(
    selector.getByRole("tab", { name: /^compare$/i }),
  ).toBeVisible();
  await expect(
    selector.getByRole("tab", { name: /^merge$/i }),
  ).toHaveCount(0);
  await expect(
    selector.getByRole("tab", { name: /^squash$/i }),
  ).toHaveCount(0);
}

test("no merge / squash UI surfaces remain (MT-182, closes MT-154 + MT-156 by feature removal)", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // ── 1. Each repo type's Graph tab — View + Compare only ────────────
  const bundle = await firstInLibrary(page, "bundle");
  await page.goto(
    `/users/${encodeURIComponent(bundle.username)}/bundles/${encodeURIComponent(bundle.slug)}?tab=graph`,
  );
  await expectViewCompareOnly(page);

  const workout = await firstInLibrary(page, "workout");
  await page.goto(
    `/users/${encodeURIComponent(workout.username)}/workouts/${encodeURIComponent(workout.slug)}?tab=graph`,
  );
  await expectViewCompareOnly(page);

  const program = await firstInLibrary(page, "program");
  await page.goto(
    `/users/${encodeURIComponent(program.username)}/programs/${encodeURIComponent(program.slug)}?tab=graph`,
  );
  await expectViewCompareOnly(page);

  // ── 2. /workspace renders no Merge Resolutions section ─────────────
  await page.goto("/workspace");
  await expect(
    page.getByRole("heading", { level: 1, name: "Workspace" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByRole("heading", { level: 2, name: /merge resolutions/i }),
  ).toHaveCount(0);
  await expect(page.getByText(/no pending merges/i)).toHaveCount(0);

  // ── 3. IDB schema at v3, no merge-resolution rows survive a wipe ───
  const dbState = await page.evaluate(async () => {
    // Open the running app's drafts DB and read its version + the count
    // of any `merge-resolution` rows. The v3 upgrade migration wipes
    // legacy rows, so a count of 0 here proves both that the migration
    // ran and that nothing in the new code path produces such rows.
    return new Promise<{ version: number; mergeRows: number }>(
      (resolve, reject) => {
        const open = indexedDB.open("pushpull-drafts");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("drafts")) {
            db.close();
            resolve({ version: db.version, mergeRows: 0 });
            return;
          }
          const tx = db.transaction("drafts", "readonly");
          const store = tx.objectStore("drafts");
          // Walk the store with a cursor — we can't use the by-type
          // index with the legacy "merge-resolution" key under typed
          // bindings, so iterate and count manually.
          let count = 0;
          const cursorReq = store.openCursor();
          cursorReq.onerror = () => {
            db.close();
            reject(cursorReq.error);
          };
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
              const value = cursor.value as { type?: string };
              if (value?.type === "merge-resolution") count += 1;
              cursor.continue();
              return;
            }
            db.close();
            resolve({ version: db.version, mergeRows: count });
          };
        };
      },
    );
  });
  expect(dbState.version).toBeGreaterThanOrEqual(3);
  expect(dbState.mergeRows).toBe(0);

  w.stop();
  await apiLogout(page);
});
