import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Visual QA E2E suite — Phase 6 of the testing-infra plan, migrating the
 * OBS-1 7-item checklist out of
 * `documentation/plans/reaudits/features_01_09_implementation.md` §5.1 into
 * the Playwright framework.
 *
 * Automatable assertions live here; visual-judgment items (colour, tooltip
 * placement, transition smoothness, animation fidelity, match-highlight
 * legibility) live in `.claude/mcp/tests/visual_qa.md` for the `mcp-qa`
 * agent or a human runner. The split is deliberate: pixel-diff on a
 * dev-stack with unstable font metrics is brittle. Structural assertions
 * are reliable and cheap; the judgment pass is scheduled separately.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus`. The seeder
 * guarantees the 16-muscle-group heatmap has non-zero data, ≥ 500 discover
 * items for virtualization, and the QA user exists for authed routes.
 *
 * Item 3 (rate-limit banner / modal) is *not* automated here — triggering
 * tier transitions requires poisoning the Laravel rate-limit cache and
 * clearing it afterwards via `docker exec … cache:clear`. The isolation
 * cost isn't worth the coverage; visual_qa.md §3 carries the manual pass.
 */

const VIEWPORTS = {
  mobile: { width: 375, height: 812 },
  mobileBreakpoint: { width: 600, height: 900 },
  desktop: { width: 1440, height: 900 },
} as const;

// Structural-assertion suite. Retrying on a fresh browser context against
// a live Sanctum/CSRF stack poisons server-side session state (the second
// login attempt races the first's still-open session and gets 419 on
// header/cookie mismatch). Retries are off so a real failure surfaces
// immediately with a single reproducible trace.
test.describe.configure({ mode: "serial", retries: 0 });

let stopConsoleWatch: () => void;
let stopServerWatch: () => void;

test.beforeAll(() => {
  // Start each spec run from a clean rate-limit slate. The per-IP auth
  // login throttle accumulates across tests in this suite and will 429
  // the last test in the sequence on a repeated local run.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[visual-qa.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.beforeEach(async ({ page }, testInfo) => {
  // Clear the Laravel cache between tests too — every test logs in and
  // each login burns one slot against the 6/min auth throttle, so back-
  // to-back tests drain the bucket. Skipping this on the very first
  // test avoids a redundant call right after beforeAll.
  const isFirstTest = testInfo.workerIndex === 0 && testInfo.retry === 0 &&
    testInfo.title.startsWith("step 1");
  if (!isFirstTest) {
    try {
      execSync(
        "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
        { stdio: "pipe" },
      );
    } catch {
      // Best-effort; the afterAll cleanup picks up the slack.
    }
  }
  stopConsoleWatch = watchConsoleErrors(page, [
    // Dev-mode Next.js HMR over an nginx-proxied TLS socket fails harmlessly.
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
    // 4xx resource loads are expected on some pages (unauthed probes, 429
    // test rigs) and log as console.error "Failed to load resource" in
    // Chromium. These are structural, not regressions.
    /Failed to load resource.*status of (401|404|422|429|503)/,
    // Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): the dev nginx
    // api-zone burst is now env-driven (dev=200, prod=30) and absorbs
    // the discover initial render wave. The CORS / net::ERR_FAILED
    // ignores that used to paper over the 503 overflow are removed —
    // a surfacing of those now signals a real regression, not dev noise.
  ]);
  stopServerWatch = watchServerErrors(page, [
    // Dev-mode Turbopack chunk compilation occasionally returns 503 via
    // nginx. Prod builds are pre-compiled so this is a dev-only transient.
    /\/_next\//,
  ]);
  // Every test owns its own viewport — Playwright retains the last size on
  // the shared browser context when running in serial mode. Default back
  // to desktop so a test that forgets to set its own size still runs
  // against the "canonical" resolution.
  await page.setViewportSize(VIEWPORTS.desktop);
});

test.afterEach(async () => {
  stopServerWatch();
  stopConsoleWatch();
});

test.afterAll(async () => {
  // Clear the Laravel rate-limit + session cache so a repeat run of
  // this spec starts from a clean slate. `auth.spec.ts` does the same
  // for the same reason.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[visual-qa.spec cleanup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

// ── Step 1 — Block-type picker at 375 px ──────────────────────────────────

test("step 1 — block-type picker shows 'Mechanical drop set' at 375 px", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.setViewportSize(VIEWPORTS.mobile);
  await page.goto("/library/workouts/new");

  // Fill the required metadata so the form is submittable. Not submitting
  // — only the builder needs to mount.
  await page.getByLabel("Name").fill("visual-qa-mechanical-drop-set");
  await page.getByLabel("Description").fill("visual-qa spec draft");
  await page.getByLabel("Visibility").selectOption({ index: 1 });

  // Seed the first block row — the builder renders with an empty list,
  // and "Add block" creates a block row with the default type chip.
  await page.getByRole("button", { name: /add block/i }).click();

  // Radix Popover Trigger renders as a <button> with class
  // `block-builder-type-chip`. Click it to open the listbox.
  const chip = page.locator(".block-builder-type-chip").first();
  await expect(chip).toBeVisible();
  await chip.click();

  // Verify the longest label renders as an option in the listbox. The
  // listbox is portaled to document.body via Radix's Popover.Portal; use
  // a page-level locator.
  const mechanicalOption = page.getByRole("option", {
    name: /^Mechanical drop set$/i,
  });
  await expect(mechanicalOption).toBeVisible();

  // Guard against horizontal overflow at the mobile viewport — a common
  // regression mode when a long chip label is not truncated and pushes
  // the block row wider than the viewport.
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step1_mobile_picker_open.png",
    fullPage: false,
  });

  // Close the picker to avoid leaking a focused popover into the next test.
  await page.keyboard.press("Escape");
  await apiLogout(page);
});

// ── Step 2 — Body heatmap (16 groups) on /stats ────────────────────────────

test("step 2 — stats heatmap renders 16 muscle groups on front + back silhouettes", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.goto("/stats");

  // Both silhouettes expose `role="img"` with an aria-label ending in
  // "body muscle volume heatmap".
  const frontSvg = page.getByRole("img", {
    name: /front body muscle volume heatmap/i,
  });
  const backSvg = page.getByRole("img", {
    name: /back body muscle volume heatmap/i,
  });
  await expect(frontSvg).toBeVisible();
  await expect(backSvg).toBeVisible();

  // Seeded data spreads logged volume across all 16 groups. The heatmap
  // path count sums the front and back muscle-group region lists; the
  // architectural lower bound is 16.
  const regionCount = await page.locator(".muscle-heatmap-region").count();
  expect(regionCount).toBeGreaterThanOrEqual(16);

  // At least one region must carry a "weighted volume N" aria-label with
  // N > 0 — otherwise the seeder failed to distribute logged workouts
  // (see Phase A Phase 4 edge case — "Stats data existence").
  const regionLabels = await page
    .locator(".muscle-heatmap-region")
    .evaluateAll((paths) =>
      (paths as SVGPathElement[]).map((p) => p.getAttribute("aria-label") ?? ""),
    );
  const hasLoggedVolume = regionLabels.some((label) => {
    const match = label.match(/weighted volume\s+([\d.]+)/i);
    return match !== null && parseFloat(match[1]) > 0;
  });
  expect(
    hasLoggedVolume,
    "Expected at least one muscle-heatmap region to report a non-zero weighted volume. Did `make seed-large-corpus` run before this spec?",
  ).toBe(true);

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step2_desktop.png",
    fullPage: false,
  });

  // Mobile stacked layout — `data-layout` on the outer container flips
  // from `side-by-side` → `stacked` at the responsive breakpoint.
  await page.setViewportSize(VIEWPORTS.mobile);
  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step2_mobile_stacked.png",
    fullPage: false,
  });

  // Full-page axe scan is deferred to the Phase 7 accessibility spec.
  // The heatmap's `<path aria-label="...">` pattern (visible to screen
  // readers via the parent `<svg role="img">`) trips axe's
  // `aria-prohibited-attr` rule because `<path>` has no implicit role
  // that permits aria-label. That's a design-language call that lives in
  // the accessibility spec's scope, not Phase 6's. Phase 6 is strictly a
  // migration of the OBS-1 visual checklist.

  await apiLogout(page);
});

// ── Step 4 — Discover FTS search ──────────────────────────────────────────

test("step 4 — discover FTS search returns results and supports sort toggling", async ({
  page,
}) => {
  // /discover lives under the `(app)` route group and is gated by
  // `RequireAuth`. Log in first so the page renders instead of bouncing
  // to /login.
  await apiLoginAsQaUser(page);

  // Explicit relevance request — a plain `?search=bench` may or may not
  // snap to relevance depending on the default sort logic; naming the
  // sort verifies the backend / frontend agree on the key.
  await page.goto("/discover?search=bench&sort=relevance");

  // Wait for the discover grid to render at least one virtual row.
  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  // Library + Filter Rework Phase E (2026-04-24): the page-level
  // `<SearchAutocomplete>` + `.discover-search-row` row were removed.
  // The search input is now the panel's plain-text slot — rendered as
  // `<input type="search">` inside `.unified-filter-search` with ARIA
  // role `searchbox`. The value is the raw `?search=` param verbatim
  // (no token round-trip), so `bench` comes back as `bench` exactly.
  const searchInput = page.getByRole("searchbox", { name: /search discover/i });
  await expect(searchInput).toBeVisible();
  await expect(searchInput).toHaveValue(/bench/);

  // Sort control is the #unified-filter-sort <select> in the filter
  // panel. Verify "Relevance" is an available option (feature 06 added it).
  const sortSelect = page.locator("#unified-filter-sort");
  await expect(sortSelect).toBeVisible();
  const optionValues = await sortSelect
    .locator("option")
    .evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
  expect(optionValues).toContain("relevance");
  expect(optionValues).toContain("newest");

  // Toggle from Relevance → Newest. The URL serializer drops `sort` when
  // it matches the default (`newest`), so the success condition is
  // *absence* of `sort=relevance`, not the presence of `sort=newest`.
  await sortSelect.selectOption("newest");
  await page.waitForURL(
    (url) => url.searchParams.get("sort") !== "relevance",
    { timeout: 5_000 },
  );
  await expect(sortSelect).toHaveValue("newest");

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step4_bench_newest.png",
    fullPage: false,
  });

  await apiLogout(page);
});

// ── Step 5 — Virtualized discover grid bounds ─────────────────────────────

test("step 5 — virtualized grid renders a bounded row window for ≥500 items", async ({
  page,
}) => {
  // /discover is auth-gated (see step 4 note). Login before hitting it.
  await apiLoginAsQaUser(page);
  await page.goto("/discover");

  const grid = page.locator(".discover-grid");
  await expect(grid).toBeVisible({ timeout: 10_000 });
  await expect(grid).toHaveAttribute("data-virtual-columns", /\d+/);

  // Wait for the first virtual row to paint (React Query renders a
  // loading state first).
  await expect(grid.locator(".discover-virtual-row").first()).toBeVisible({
    timeout: 10_000,
  });

  // The virtualizer keeps a bounded window of rows around the scroll
  // position. At the top of the page with ≥500 items in the list, only
  // ~10-25 rows should live in the DOM (column-count × overscan). A
  // cap of 60 is generous — anything higher means virtualization
  // regressed.
  const rowCount = await grid.locator(".discover-virtual-row").count();
  expect(
    rowCount,
    `Expected ≤ 60 rendered virtual rows, got ${rowCount}. Virtualization may have regressed.`,
  ).toBeLessThanOrEqual(60);
  expect(rowCount).toBeGreaterThan(0);

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step5_desktop_top.png",
    fullPage: false,
  });

  await apiLogout(page);
});

// ── Step 6 — Search history clear button wiring ───────────────────────────

test("step 6 — search history clear button gates on store content", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Navigate straight to /settings/appearance instead of bouncing via
  // /discover. /discover's initial render wave (categories + muscles +
  // muscle-groups + discover) hits the nginx api-zone burst limit when
  // the test harness fires everything in parallel; a 503 on `/auth/user`
  // during that wave bounces RequireAuth to /login. /settings/appearance
  // only queries `/auth/user` + reads IDB, so no burst pressure.
  await page.goto("/settings/appearance");
  await expect(page).toHaveURL(/\/settings\/appearance/, { timeout: 10_000 });

  // Seed the search-history store directly. The store only exists after
  // the app opens the DB for the first time (upgrade callback creates
  // the object store). Re-open at version 2 with an upgrade handler
  // that mirrors `lib/idb/db.ts` so this test works on a fresh browser
  // profile where the app has not yet touched IDB.
  await page.evaluate(async () => {
    const DB_NAME = "pushpull-drafts";
    const DB_VERSION = 2;
    const DRAFTS_STORE = "drafts";
    const STORE = "search-history";
    return new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, DB_VERSION);
      open.onerror = () => reject(open.error);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(DRAFTS_STORE)) {
          const drafts = db.createObjectStore(DRAFTS_STORE, { keyPath: "key" });
          drafts.createIndex("by-type", "type", { unique: false });
          drafts.createIndex("by-repo", ["repoType", "repoId"], {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("by-timestamp", "timestamp", { unique: false });
        }
      };
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        // Clear any prior runs, then seed 3 entries (enough to enable
        // the clear button — the FIFO / persistence judgment lives in
        // the manual visual_qa.md step).
        store.clear();
        const now = Date.now();
        store.put({ id: "vqa-1", query: "visual-qa-1", timestamp: now - 200 });
        store.put({ id: "vqa-2", query: "visual-qa-2", timestamp: now - 100 });
        store.put({ id: "vqa-3", query: "visual-qa-3", timestamp: now });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  // Broadcast the change event so `useSearchHistory` re-reads the
  // store. Without this the component's cached snapshot (empty)
  // persists and the button stays disabled.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("search-history:changed"));
  });

  const clearButton = page.locator(".settings-clear-history");
  await expect(clearButton).toBeVisible();
  await expect(clearButton).toBeEnabled();

  // Confirm the dialog → button disables once the store is empty.
  await clearButton.click();
  const confirm = page.getByRole("button", { name: /^Clear$/ });
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(clearButton).toBeDisabled({ timeout: 5_000 });

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step6_history_after_clear.png",
    fullPage: false,
  });

  await apiLogout(page);
});

// ── Step 7 — Top-bar popover shows on desktop, hides below 640 px ─────────

test("step 7 — top-bar popover appears at desktop width and hides below 640 px", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await page.setViewportSize(VIEWPORTS.desktop);
  await page.goto("/discover");

  // Top-bar search has aria-label "Search" (distinct from the discover
  // page's "Search discover" combobox).
  const topBarSearch = page.getByRole("combobox", { name: /^Search$/ });
  await expect(topBarSearch).toBeVisible();
  await topBarSearch.click();
  await topBarSearch.fill("chest");

  // Popover opens after the 400 ms debounce + a React Query fetch cycle.
  // 3 s is ample headroom.
  const popover = page.locator('[data-testid="top-bar-search-popover"]');
  await expect(popover).toBeVisible({ timeout: 3_000 });

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step7_desktop_popover.png",
    fullPage: false,
  });

  // Shrink below the 640 px breakpoint — the popover watches
  // `matchMedia("(max-width: 639px)")` and closes on change.
  await page.setViewportSize(VIEWPORTS.mobileBreakpoint);
  await expect(popover).toBeHidden({ timeout: 3_000 });

  await page.screenshot({
    path: "../../.claude/mcp/results/visual_qa_step7_mobile_no_popover.png",
    fullPage: false,
  });

  await apiLogout(page);
});
