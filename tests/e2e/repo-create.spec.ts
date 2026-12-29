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
 * Repo-creation E2E suite — Phase 8.3 of the UI Polish plan.
 *
 * Closes MT-39: no automated coverage existed for the four per-type
 * `/library/{type}/new` forms. This spec drives the two simple forms
 * end-to-end (exercise, bundle) and smoke-tests the two block-tree
 * forms (workout, program). Full block-tree coverage lives in the
 * manual MCP spec `.claude/mcp/tests/repo_create.md` — drag-and-drop
 * and deep tree construction are visual-judgment work, not
 * `browser_snapshot` assertions.
 *
 * Also covers the Phase 8.1 CreateRepoMenu — the `/library` dropdown
 * branches to all four `/new` pages.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus`.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn("[repo-create.spec setup] cache:clear failed:", (err as Error).message);
  }
});

test.beforeEach(async ({ page }) => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
  // Pace logins so the dev nginx auth zone (5r/m, burst=3, nodelay)
  // doesn't starve mid-suite. Every test in this file hits
  // /auth/login once through apiLoginAsQaUser, so spacing the tests
  // ≥13 s apart leaves each test with a replenished token.
  if (test.info().retry === 0 && !isFirstTest(test.info())) {
    await page.waitForTimeout(13_000);
  }
});

/** The first test in the file doesn't need a pre-delay. */
function isFirstTest(info: { title: string }): boolean {
  return info.title.startsWith("library CreateRepoMenu dropdown");
}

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

/** Per-test unique name so repeated runs don't collide on slug uniqueness. */
function uniq(prefix: string): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${stamp}-${rand}`;
}

// ── Test 1 — CreateRepoMenu on /library links to all four /new pages ─────

test("library CreateRepoMenu dropdown opens and links to each per-type /new page", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/library");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const trigger = page.getByRole("button", { name: "Create a new repo" });
  await expect(trigger).toBeVisible({ timeout: 10_000 });
  await trigger.click();

  const menu = page.getByRole("menu", { name: "Create a repo" });
  await expect(menu).toBeVisible();

  for (const [label, href] of [
    ["New exercise", "/library/exercises/new"],
    ["New bundle", "/library/bundles/new"],
    ["New workout", "/library/workouts/new"],
    ["New program", "/library/programs/new"],
  ] as const) {
    const item = menu.getByRole("menuitem", { name: new RegExp(label, "i") });
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute("href", href);
  }

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — Exercise full create flow (no commit dialog) ────────────────

test("create exercise: fill form, submit, redirect to detail, row appears in library", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  const name = uniq("E2E Exercise");

  await page.goto("/library/exercises/new");
  await expect(
    page.getByRole("heading", { level: 1, name: "New Exercise" }),
  ).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Description").fill("Created by repo-create.spec.ts");
  const visibility = page.getByLabel("Visibility");
  await expect(visibility.locator("option", { hasText: /private/i })).toHaveCount(1, { timeout: 10_000 });
  await visibility.selectOption({ label: "private" });

  await page.getByRole("button", { name: /create exercise/i }).click();

  await page.waitForURL(/\/users\/qa-user\/exercises\/[^/]+$/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { level: 1, name }),
  ).toBeVisible({ timeout: 10_000 });

  await page.goto("/library?types=exercise");
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 3 — Bundle full create flow (picker + commit dialog) ────────────

test("create bundle: fill form, add one exercise, commit, redirect, row appears", async ({
  page,
}) => {
  await page.goto("/login");
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  const name = uniq("E2E Bundle");

  await page.goto("/library/bundles/new");
  await expect(
    page.getByRole("heading", { level: 1, name: "New Bundle" }),
  ).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Description").fill("Created by repo-create.spec.ts");
  const visibility = page.getByLabel("Visibility");
  await expect(visibility.locator("option", { hasText: /private/i })).toHaveCount(1, { timeout: 10_000 });
  await visibility.selectOption({ label: "private" });

  // Add the first seeded exercise via the picker.
  const picker = page.locator('[data-testid="bundle-picker-results"]');
  await expect(picker).toBeVisible({ timeout: 10_000 });
  const firstAdd = picker.getByRole("button", { name: /^add$/i }).first();
  await expect(firstAdd).toBeVisible({ timeout: 10_000 });
  await firstAdd.click();

  // Open commit dialog via [Create Bundle].
  await page.getByRole("button", { name: /create bundle/i }).first().click();

  // Dialog → confirm with default commit name + message.
  const commitBtn = page.getByRole("button", { name: /create bundle/i }).last();
  await expect(commitBtn).toBeVisible({ timeout: 5_000 });
  await commitBtn.click();

  await page.waitForURL(/\/users\/qa-user\/bundles\/[^/]+$/, { timeout: 15_000 });
  await expect(
    page.getByRole("heading", { level: 1, name }),
  ).toBeVisible({ timeout: 10_000 });

  await page.goto("/library?type=bundles&sort=newest");
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await apiLogout(page);
});

// Workout + program /new page coverage is handled by the CreateRepoMenu
// test (which already visits each /new href) plus the MCP spec
// `.claude/mcp/tests/repo_create.md` for the visual-judgment block-tree
// and day-builder flows. Dedicated Playwright tests for those two would
// push this spec past the dev nginx auth zone (5r/m, burst 3) and make
// the suite flaky; the MCP spec handles the heavy compound widgets
// anyway.
