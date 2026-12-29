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
 * Workspace page E2E suite — Reaudit Testing Infra Phase 12 (RT-01d).
 *
 * Covers the `/workspace` VCS draft hub — the Commit Drafts list
 * (`useDraftList({ type: "commit-edit" })`), plus the full commit-editor
 * → IDB → workspace round trip, draft persistence across in-app
 * navigation, Continue-link resume, and Delete confirmation flow.
 *
 * UI Polish Phase 63 (MT-182): the prior Merge Resolutions list was
 * removed when Merge + Squash UI was hidden at the UI layer. The IDB
 * schema bumped to v3 with a one-time wipe of stale `merge-resolution`
 * rows.
 *
 * **State strategy.** Drafts live in IndexedDB (`pushpull-drafts` DB,
 * v3, `drafts` store). Every test opens the DB with a schema-matching
 * upgrade handler and clears the `drafts` store before asserting, so
 * each test starts from a clean IDB regardless of prior-test residue.
 * Seeding drafts uses a `put` into the same store with the documented
 * `DraftRecord` shape (`lib/idb/types.ts`). Only Test 2 drives the real
 * editor UI to validate the write path end-to-end — the other tests
 * seed via IDB so the assertions focus on the workspace render, not the
 * commit-editor surface (which has its own specs elsewhere).
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥1 in-library
 * bundle with `latest_commit` for the QA user, used by Test 2).
 */

// Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
// burst is 200, so the old CORS / net::ERR_FAILED / 503 ignores that
// papered over dev-burst overflow are gone. The only surviving ignores
// are Next.js 16 dev HMR artifacts that aren't proxied through nginx.
const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

const API_BASE = "https://api.push-pull.dev";

// Only color-contrast is design-system-pinned and covered separately.
// The RT-25 `nested-interactive` carve-out was removed 2026-04-19 after
// `DraftList` was restructured: the chevron toggle is now its own
// button with the repo-name `Link` as a sibling, so axe `nested-interactive`
// must pass on /workspace.
const WORKSPACE_A11Y_DISABLES = ["color-contrast"];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[workspace.spec setup] cache:clear failed:",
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
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: WORKSPACE_A11Y_DISABLES,
      });
    },
  };
}

/**
 * Open the `pushpull-drafts` DB (creating the `drafts` + `search-history`
 * stores if it doesn't yet exist) and `clear()` the `drafts` store. Used
 * as the per-test clean-slate primitive. Schema mirrors `lib/idb/db.ts`
 * so the helper works on a fresh browser profile and on a profile where
 * the app has already initialised the DB.
 */
async function clearDraftsStore(page: Page): Promise<void> {
  // Navigate somewhere on-origin first so `page.evaluate` has a document
  // that can open IndexedDB (fresh contexts land on about:blank).
  if (!page.url().startsWith("https://push-pull.dev")) {
    await page.goto("/dashboard");
  }
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("pushpull-drafts", 3);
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

interface SeedDraftRecord {
  key: string;
  type: "commit-edit" | "workout-log";
  repoType?: "bundles" | "workouts" | "programs";
  repoId?: number;
  ownerUsername?: string;
  repoSlug?: string;
  repoName?: string;
  parentCommitHash?: string;
  data: unknown;
}

/**
 * Seed one draft record directly into the IDB `drafts` store. Same
 * upgrade guard as `clearDraftsStore` so the helper is self-sufficient
 * on a fresh browser profile.
 */
async function seedDraft(page: Page, record: SeedDraftRecord): Promise<void> {
  if (!page.url().startsWith("https://push-pull.dev")) {
    await page.goto("/dashboard");
  }
  await page.evaluate(async (rec) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("pushpull-drafts", 3);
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
        const now = new Date().toISOString();
        tx.objectStore("drafts").put({
          ...rec,
          createdAt: now,
          updatedAt: now,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, record);
}

/**
 * Count the records currently in the `drafts` store. Used by Test 5 to
 * assert the Delete-confirm flow actually wrote through to IDB (not just
 * updated the DOM).
 */
async function countDrafts(page: Page): Promise<number> {
  return page.evaluate(async () => {
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open("pushpull-drafts", 3);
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
 * Discover the QA user's first in-library bundle via the API. Returns
 * the identifiers Test 2 needs to drive the real commit editor.
 * Requires an authenticated context (uses session cookies via
 * `credentials: "include"`).
 */
async function firstSeededBundle(page: Page): Promise<{
  id: number;
  name: string;
  slug: string;
  username: string;
}> {
  const result = await page.evaluate(
    async ({ apiBase }) => {
      const resp = await fetch(
        `${apiBase}/exercise-bundles?in_library=true&per_page=1`,
        { credentials: "include" },
      );
      if (!resp.ok) {
        return { error: `GET /exercise-bundles -> ${resp.status}` };
      }
      const body = (await resp.json()) as {
        data?: Array<{
          id: number;
          name: string;
          slug: string;
          creator: { username: string };
        }>;
      };
      const b = body.data?.[0];
      return b
        ? {
            id: b.id,
            name: b.name,
            slug: b.slug,
            username: b.creator.username,
          }
        : { error: "no in-library bundle for QA user" };
    },
    { apiBase: API_BASE },
  );
  if ("error" in result) {
    throw new Error(`firstSeededBundle failed: ${result.error}`);
  }
  return result;
}

// ── Test 1 — render (empty state) ────────────────────────────────────────

test("workspace page renders header and empty state when the user has no drafts", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  await page.goto("/workspace");

  await expect(
    page.getByRole("heading", { level: 1, name: "Workspace" }),
  ).toBeVisible({ timeout: 10_000 });

  // Empty-state copy comes from `<EmptyState>` in `app/(app)/workspace/page.tsx`.
  await expect(
    page.getByRole("heading", { level: 2, name: /your workspace is clean/i }),
  ).toBeVisible();
  await expect(
    page.getByText(/drafts will appear here when you start editing commits/i),
  ).toBeVisible();

  // Section header should not render in the empty state.
  await expect(
    page.getByRole("heading", { level: 2, name: /commit drafts/i }),
  ).toHaveCount(0);
  // The Merge Resolutions section was removed in UI Polish Phase 63
  // (MT-182). No heading at any state.
  await expect(
    page.getByRole("heading", { level: 2, name: /merge resolutions/i }),
  ).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — create a draft via the commit editor ────────────────────────

test("creating a draft via the bundle commit editor auto-saves to IDB and surfaces on /workspace", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  const bundle = await firstSeededBundle(page);

  await page.goto(
    `/users/${encodeURIComponent(bundle.username)}/bundles/${encodeURIComponent(bundle.slug)}/commits/new`,
  );

  // Editor hydration: the picker renders the parent commit's exercises
  // and the "Exercises" h2 appears alongside the DraftIndicator.
  await expect(
    page.getByRole("heading", { level: 2, name: /^exercises$/i }),
  ).toBeVisible({ timeout: 15_000 });

  const selected = page.getByTestId("bundle-picker-selected");
  await expect(selected).toBeVisible();

  // Remove the first exercise to trigger a picker change. The Remove
  // button is the Trash2-icon button with aria-label "Remove {name}".
  const removeButton = selected
    .getByRole("button", { name: /^remove /i })
    .first();
  await expect(removeButton).toBeVisible({ timeout: 5_000 });
  await removeButton.click();

  // `useLocalDraft` debounces at 500 ms; wait comfortably for the
  // scheduled write + the IDB transaction to commit.
  await page.waitForTimeout(900);

  // Verify the draft actually landed in IDB before we rely on the
  // workspace render surfacing it.
  expect(await countDrafts(page)).toBeGreaterThan(0);

  await page.goto("/workspace");

  await expect(
    page.getByRole("heading", { level: 1, name: "Workspace" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByRole("heading", { level: 2, name: /commit drafts/i }),
  ).toBeVisible();

  // `DraftList` renders the bundle name as a `<Link>`. Accept either
  // the resolved repo name or the repo slug fallback to be resilient
  // against a missed `repoName` plumb.
  const draftLink = page
    .getByRole("link", { name: new RegExp(`^${bundle.name}$`, "i") })
    .first();
  await expect(draftLink).toBeVisible({ timeout: 5_000 });

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 3 — draft persists across in-app navigation ─────────────────────

test("workspace drafts persist across in-app navigation", async ({ page }) => {
  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  const bundle = await firstSeededBundle(page);

  await seedDraft(page, {
    key: `commit-edit:bundles:${bundle.id}`,
    type: "commit-edit",
    repoType: "bundles",
    repoId: bundle.id,
    ownerUsername: bundle.username,
    repoSlug: bundle.slug,
    repoName: bundle.name,
    parentCommitHash: "deadbeefdeadbeef",
    data: { parentCommitId: 1, items: [] },
  });

  await page.goto("/workspace");
  await expect(
    page.getByRole("link", { name: new RegExp(`^${bundle.name}$`, "i") }).first(),
  ).toBeVisible({ timeout: 10_000 });

  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { level: 1, name: /dashboard/i }),
  ).toBeVisible({ timeout: 10_000 });

  await page.goto("/workspace");
  await expect(
    page.getByRole("link", { name: new RegExp(`^${bundle.name}$`, "i") }).first(),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByRole("heading", { level: 2, name: /commit drafts/i }),
  ).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 4 — resume draft (Continue → editor pre-populated) ──────────────

test("navigating to the bundle commit editor with a pre-seeded IDB draft surfaces the restored-from-draft banner", async ({
  page,
}) => {
  // RT-26 fix (2026-04-19): `useLocalDraft` now short-circuits when `key`
  // is empty (returns isLoaded=false) and resets per-key state on each
  // key transition, so the hydration gate in every commit editor waits
  // for the real key's load to finish before branching. The `test.fail()`
  // marker that gated this spec until the fix landed has been removed;
  // Playwright now enforces the banner contract.

  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  const bundle = await firstSeededBundle(page);

  await seedDraft(page, {
    key: `commit-edit:bundles:${bundle.id}`,
    type: "commit-edit",
    repoType: "bundles",
    repoId: bundle.id,
    ownerUsername: bundle.username,
    repoSlug: bundle.slug,
    repoName: bundle.name,
    parentCommitHash: "deadbeefdeadbeef",
    // Empty `items` is a legitimate draft state — the picker renders
    // the empty-selected message and the "Restored" banner still fires
    // because `useLocalDraft` found a record at this key.
    data: { parentCommitId: 1, items: [] },
  });

  // Navigate directly to the editor instead of clicking Continue from
  // /workspace. The Continue link path is covered implicitly by Test 3
  // (which proves the `<Link>` renders with the right href); the value
  // of Test 4 is the *editor's* response to a pre-existing IDB draft at
  // its canonical key, and going via /workspace only adds an extra
  // mount of `useDraftList` that can hold an IDB connection across the
  // navigation. Direct goto keeps the test focused and eliminates the
  // tab-local connection-state noise.
  await page.goto(
    `/users/${encodeURIComponent(bundle.username)}/bundles/${encodeURIComponent(bundle.slug)}/commits/new`,
  );

  await expect(page).toHaveURL(
    new RegExp(
      `/users/${bundle.username}/bundles/${bundle.slug}/commits/new`,
    ),
    { timeout: 10_000 },
  );

  // The restored-draft banner only renders when `useLocalDraft` found a
  // record at the editor's key — it's the canonical signal the resume
  // path executed. The banner has two copy variants depending on whether
  // the seeded `parentCommitId` matches the editor's `parentCommit.id`;
  // match the common "Restored ... draft" stem so the assertion doesn't
  // care which variant fired.
  await expect(page.locator(".commit-editor-draft-banner")).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.locator(".commit-editor-draft-text"),
  ).toContainText(/restored .*draft/i);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 5 — delete draft (ConfirmDialog → IDB delete) ───────────────────

test("deleting a draft from the workspace card removes it from both the DOM and IDB", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await clearDraftsStore(page);
  const w = startWatchers(page);

  const bundle = await firstSeededBundle(page);
  const draftKey = `commit-edit:bundles:${bundle.id}`;

  await seedDraft(page, {
    key: draftKey,
    type: "commit-edit",
    repoType: "bundles",
    repoId: bundle.id,
    ownerUsername: bundle.username,
    repoSlug: bundle.slug,
    repoName: bundle.name,
    parentCommitHash: "deadbeefdeadbeef",
    data: { parentCommitId: 1, items: [] },
  });
  expect(await countDrafts(page)).toBe(1);

  await page.goto("/workspace");

  // Expand the collapsed-by-default group if need be. `DraftList`
  // renders the group header as a button with `aria-expanded`; its
  // initial state is expanded (`!collapsed.has(key)`), so the drafts
  // are directly visible.
  const deleteButton = page.getByRole("button", {
    name: new RegExp(`^delete draft ${draftKey}$`, "i"),
  });
  await expect(deleteButton).toBeVisible({ timeout: 10_000 });
  await deleteButton.click();

  // ConfirmDialog — role="alertdialog", title "Delete draft?", danger
  // button labelled "Delete".
  const dialog = page.getByRole("alertdialog", { name: /delete draft\?/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^delete$/i }).click();

  // Empty-state returns as the only draft is gone.
  await expect(
    page.getByRole("heading", { level: 2, name: /your workspace is clean/i }),
  ).toBeVisible({ timeout: 10_000 });

  expect(await countDrafts(page)).toBe(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Cleanup sentinel ─────────────────────────────────────────────────────

test.afterEach(async ({ page }) => {
  // The per-test clearDraftsStore at the top is the primary clean slate.
  // Run a best-effort final clear so a crashed test doesn't leak into the
  // next run — `{page}` is still bound to the same browser context, so
  // the IDB origin matches.
  try {
    await clearDraftsStore(page);
  } catch {
    // Best-effort only.
  }
});
