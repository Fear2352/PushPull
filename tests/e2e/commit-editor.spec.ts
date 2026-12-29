import { test, expect, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  runAccessibilityScan,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Commit-editor E2E coverage — Phase 8.5 of the UI Polish plan.
 *
 * Closes the remaining commit-editor coverage gap flagged by MT-39:
 * `workspace.spec.ts` already proves the bundle commit editor writes
 * drafts to IDB and surfaces them on `/workspace` (see Test 2 there).
 * This spec extends that coverage to the workout commit editor — the
 * more complex editor built on the @dnd-kit block tree. We touch only
 * the click-driven affordances (editing a block's `Sets` input) so the
 * test remains stable; drag-and-drop rearrangement of the tree lives
 * in the MCP spec `.claude/mcp/tests/repo_create.md` Step 3.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥1 in-library
 * workout for the QA user with at least one block carrying one
 * exercise — the seeder creates 50 such workouts).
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
    console.warn("[commit-editor.spec setup] cache:clear failed:", (err as Error).message);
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
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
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

async function clearDraftsStore(page: Page): Promise<void> {
  if (!page.url().startsWith("https://push-pull.dev")) {
    await page.goto("/dashboard");
  }
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("pushpull-drafts", 2);
      open.onerror = () => reject(open.error);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains("drafts")) {
          const drafts = db.createObjectStore("drafts", { keyPath: "key" });
          drafts.createIndex("by-type", "type", { unique: false });
          drafts.createIndex("by-repo", ["repoType", "repoId"], {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains("search-history")) {
          const hist = db.createObjectStore("search-history", {
            keyPath: "id",
          });
          hist.createIndex("by-timestamp", "timestamp", { unique: false });
        }
      };
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("drafts", "readwrite");
        tx.objectStore("drafts").clear();
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

async function countDrafts(page: Page): Promise<number> {
  return page.evaluate(async () => {
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open("pushpull-drafts", 2);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("drafts", "readonly");
        const req = tx.objectStore("drafts").count();
        req.onsuccess = () => {
          db.close();
          resolve(req.result);
        };
        req.onerror = () => reject(req.error);
      };
    });
  });
}

/**
 * Discover the QA user's first in-library workout via the API. Returns
 * the identifiers the editor path needs.
 */
async function firstSeededWorkout(page: Page): Promise<{
  id: number;
  name: string;
  slug: string;
  username: string;
}> {
  const result = await page.evaluate(
    async ({ apiBase }) => {
      const resp = await fetch(
        `${apiBase}/workouts?in_library=true&per_page=1`,
        { credentials: "include" },
      );
      if (!resp.ok) {
        return { error: `GET /workouts -> ${resp.status}` };
      }
      const body = (await resp.json()) as {
        data?: Array<{
          id: number;
          name: string;
          slug: string;
          creator: { username: string };
        }>;
      };
      const w = body.data?.[0];
      return w
        ? {
            id: w.id,
            name: w.name,
            slug: w.slug,
            username: w.creator.username,
          }
        : { error: "no in-library workout for QA user" };
    },
    { apiBase: API_BASE },
  );
  if ("error" in result) {
    throw new Error(`firstSeededWorkout failed: ${result.error}`);
  }
  return result;
}

// ── Test 1 — workout commit editor → IDB draft → /workspace surfaces it ──

test("editing a block's sets value in the workout commit editor auto-saves to IDB and surfaces on /workspace", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  const workout = await firstSeededWorkout(page);

  await page.goto(
    `/users/${encodeURIComponent(workout.username)}/workouts/${encodeURIComponent(workout.slug)}/commits/new`,
  );

  // Editor hydration: wait for the block-builder root to render. The
  // "Add block" affordance is a stable anchor.
  await expect(
    page.getByRole("button", { name: /add block/i }).first(),
  ).toBeVisible({ timeout: 15_000 });

  // Find the first block's Sets input — aria-label ends with " sets".
  const setsInput = page.getByLabel(/ sets$/i).first();
  await expect(setsInput).toBeVisible({ timeout: 10_000 });

  // Bump the value to trigger a change event → useLocalDraft debounces
  // at 500 ms → IDB put.
  const currentValue = await setsInput.inputValue();
  const nextValue = String((parseInt(currentValue, 10) || 1) + 1);
  await setsInput.fill(nextValue);
  await setsInput.blur();

  await page.waitForTimeout(900);

  expect(
    await countDrafts(page),
    "Expected the sets edit to land a draft in IDB",
  ).toBeGreaterThan(0);

  await page.goto("/workspace");

  await expect(
    page.getByRole("heading", { level: 1, name: "Workspace" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByRole("heading", { level: 2, name: /commit drafts/i }),
  ).toBeVisible();

  // DraftList renders the workout name as a link (or slug fallback).
  const draftLink = page
    .getByRole("link", { name: new RegExp(`^${workout.name}$`, "i") })
    .first();
  await expect(draftLink).toBeVisible({ timeout: 5_000 });

  await w.assertAndScan();
  await apiLogout(page);
});
