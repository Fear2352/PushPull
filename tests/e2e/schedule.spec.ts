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
 * Schedule page E2E suite — Reaudit Testing Infra Phase 11 (RT-01c).
 *
 * Covers the `/schedule` view: the Today column (per-program
 * `TodayWorkoutCard`) + the month-at-a-glance `MonthCalendar`
 * (programmed-day marker, click-to-detail, month navigation).
 *
 * **State strategy.** `/schedule` itself has no mutation UI; the
 * programmed-day signals come from the QA user's UserActiveProgram
 * rows. The spec wipes those rows in `beforeEach` for a deterministic
 * starting point, then seeds one via direct `POST /active-programs`
 * for the tests that need a programmed day to click (Tests 2 + 3).
 * The empty-state and month-navigation tests run against the wiped
 * state with no seed.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥1 program
 * with `is_library=true` + ≥1 program commit for the QA user).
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
      "[schedule.spec setup] cache:clear failed:",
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

// RT-24 fix (2026-04-19): the shared MonthCalendar now wraps each
// 7-cell week in a `role="row"` div, so axe `aria-required-parent` +
// `aria-required-children` pass on /schedule as well. Only color-
// contrast remains disabled (design-system-pinned).
const SCHEDULE_A11Y_DISABLES = ["color-contrast"];

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: SCHEDULE_A11Y_DISABLES,
      });
    },
  };
}

/**
 * Wipe every UserActiveProgram row for the currently-authed user —
 * same helper shape as `active-programs.spec.ts`. Kept duplicated here
 * rather than shared in a fixture module because the helper is
 * intentionally thin + cheap and the coupling is the QA user's API
 * surface, not a cross-spec contract.
 */
async function cleanupActivePrograms(page: Page): Promise<void> {
  await page.evaluate(
    async ({ apiBase }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";
      const listResp = await fetch(`${apiBase}/active-programs?per_page=100`, {
        credentials: "include",
      });
      if (!listResp.ok) return;
      const body = (await listResp.json()) as {
        data?: Array<{ id: number }>;
      };
      for (const ap of body.data ?? []) {
        await fetch(`${apiBase}/active-programs/${ap.id}`, {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken },
        });
      }
    },
    { apiBase: API_BASE },
  );
}

/**
 * Seed a single UserActiveProgram starting today (repeat_forever so
 * the schedule has programmed days well into the future, independent
 * of program total_days). Returns the program name so the detail-
 * panel assertion can match it.
 */
async function seedActiveProgramForSchedule(
  page: Page,
): Promise<{ id: number; program_name: string }> {
  const idempotencyKey = `e2e-schedule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const todayIso = new Date().toISOString().slice(0, 10);

  const result = await page.evaluate(
    async ({ apiBase, idempotencyKey, todayIso }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";

      const programsResp = await fetch(
        `${apiBase}/programs?in_library=true&per_page=1`,
        { credentials: "include" },
      );
      if (!programsResp.ok) {
        return {
          error: `GET /programs returned ${programsResp.status}`,
        };
      }
      const programs = (await programsResp.json()) as {
        data?: Array<{ id: number; name: string; slug: string; creator: { username: string } }>;
      };
      const program = programs.data?.[0];
      if (!program) return { error: "no in-library program for QA user" };

      const commitsResp = await fetch(
        `${apiBase}/users/${encodeURIComponent(program.creator.username)}/programs/${encodeURIComponent(program.slug)}/commits?per_page=1`,
        { credentials: "include" },
      );
      if (!commitsResp.ok) {
        return {
          error: `GET program commits returned ${commitsResp.status}`,
        };
      }
      const commits = (await commitsResp.json()) as {
        data?: Array<{ id: number }>;
      };
      const commit = commits.data?.[0];
      if (!commit) return { error: "program has no commits" };

      const postResp = await fetch(`${apiBase}/active-programs`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          program_commit_id: commit.id,
          start_date: todayIso,
          end_date: null,
          repeat_forever: true,
        }),
      });
      if (postResp.status !== 201) {
        const text = await postResp.text();
        return {
          error: `POST /active-programs returned ${postResp.status}: ${text.slice(0, 200)}`,
        };
      }
      const created = (await postResp.json()) as {
        data: { id: number };
      };
      return { id: created.data.id, program_name: program.name };
    },
    { apiBase: API_BASE, idempotencyKey, todayIso },
  );

  if ("error" in result) {
    throw new Error(`seedActiveProgramForSchedule failed: ${result.error}`);
  }
  return result;
}

// ── Test 1 — render ───────────────────────────────────────────────────────

test("schedule page renders header, Today column, and calendar section", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/schedule");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Schedule" }),
  ).toBeVisible({ timeout: 10_000 });

  // Manage Programs link in the page header. The EmptyState inside
  // the Today column also renders a "Manage Programs" link when the
  // user has zero active programs, so disambiguate via `.first()`.
  await expect(
    page.getByRole("link", { name: /manage programs/i }).first(),
  ).toBeVisible();

  // Today column is the `<aside>` that owns today's workout card. Its
  // visible title was removed in UI Polish Phase 10 (MT-44); the
  // region is still named "Today" via `aria-labelledby` on a
  // screen-reader-only `<h2>`, so assistive tech reaches it by role.
  await expect(
    page.getByRole("complementary", { name: "Today" }),
  ).toBeVisible();

  // Calendar section (`aria-label="Schedule calendar"`) + month grid.
  await expect(
    page.getByRole("region", { name: /schedule calendar/i }),
  ).toBeVisible();
  const grid = page.getByRole("grid", { name: /calendar for/i });
  await expect(grid).toBeVisible();

  // At least the month's worth of gridcells.
  const cells = grid.getByRole("gridcell");
  const cellCount = await cells.count();
  expect(cellCount).toBeGreaterThanOrEqual(35);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — programmed days highlight ───────────────────────────────────

test("schedule calendar highlights at least one programmed day when the user has an active program", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  await seedActiveProgramForSchedule(page);
  const w = startWatchers(page);

  await page.goto("/schedule");
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Schedule" }),
  ).toBeVisible({ timeout: 10_000 });

  // Wait for the aggregate-schedule query to resolve. A programmed
  // day is any gridcell that carries either a `.month-calendar-cell-
  // blocks` child (non-rest workout) or a `.month-calendar-cell-rest`
  // child (rest-day badge). Assert at least one such cell renders.
  const programmedCells = page.locator(
    '.month-calendar-cell:has(.month-calendar-cell-blocks), ' +
      '.month-calendar-cell:has(.month-calendar-cell-rest)',
  );
  await expect(programmedCells.first()).toBeVisible({ timeout: 10_000 });
  const programmedCount = await programmedCells.count();
  expect(
    programmedCount,
    "expected at least one programmed day cell after seeding an " +
      "active program (repeat_forever=true, start=today)",
  ).toBeGreaterThan(0);

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 3 — clicking a programmed day populates the detail panel ────────

test("schedule clicking a programmed day populates the detail aside with the scheduled workout", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  await seedActiveProgramForSchedule(page);
  const w = startWatchers(page);

  await page.goto("/schedule");
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  // Prefer a day cell with scheduled workouts (has `.cell-blocks`);
  // if none exist in the current month (e.g. the program's total_days
  // is short and every day is rest), fall back to any cell carrying a
  // programming marker.
  const workoutCell = page
    .locator('.month-calendar-cell:has(.month-calendar-cell-blocks)')
    .first();
  const restCell = page
    .locator('.month-calendar-cell:has(.month-calendar-cell-rest)')
    .first();

  const targetCell = (await workoutCell.count()) > 0 ? workoutCell : restCell;
  await expect(targetCell).toBeVisible({ timeout: 10_000 });
  await targetCell.click();

  // Detail aside opens with an h3 (the selected date) + a list of
  // rows. Assert the aside is visible; the list's first row must
  // render a `.month-calendar-detail-name` (workout name or
  // "<Program> · Rest day").
  const detail = page.locator(".month-calendar-detail");
  await expect(detail).toBeVisible({ timeout: 5_000 });

  const detailName = detail.locator(".month-calendar-detail-name").first();
  await expect(detailName).toBeVisible();
  const nameText = (await detailName.textContent())?.trim() ?? "";
  expect(nameText.length).toBeGreaterThan(0);

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 4 — month navigation ────────────────────────────────────────────

test("schedule calendar month navigation updates the header and re-renders the grid", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/schedule");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const title = page.locator(".month-calendar-title");
  await expect(title).toBeVisible({ timeout: 10_000 });
  const initialLabel = (await title.textContent())?.trim() ?? "";
  expect(initialLabel.length).toBeGreaterThan(0);

  await page.getByRole("button", { name: /next month/i }).click();

  const nextLabel = (await title.textContent())?.trim() ?? "";
  expect(
    nextLabel,
    "Expected clicking 'Next month' to change the visible month label",
  ).not.toBe(initialLabel);

  // Grid re-renders with aria-label matching the new month.
  const newGrid = page.getByRole("grid", {
    name: new RegExp(`calendar for ${nextLabel}`, "i"),
  });
  await expect(newGrid).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 5 — empty state ─────────────────────────────────────────────────

test("schedule Today column shows 'Activate a program' empty-state when user has zero active programs", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/schedule");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Schedule" }),
  ).toBeVisible({ timeout: 10_000 });

  // EmptyState inside the Today column.
  await expect(
    page.getByText(/no active programs/i),
  ).toBeVisible();
  await expect(
    page.getByText(/activate a program to start seeing today/i),
  ).toBeVisible();

  // Calendar section still renders (month grid + weekday row) even
  // when there are no programmed days — only the day "block" counts
  // should be zero.
  const grid = page.getByRole("grid", { name: /calendar for/i });
  await expect(grid).toBeVisible();

  // No gridcell should carry a `.month-calendar-cell-blocks` child
  // when the user has zero active programs.
  const programmedCells = page.locator(
    '.month-calendar-cell:has(.month-calendar-cell-blocks), ' +
      '.month-calendar-cell:has(.month-calendar-cell-rest)',
  );
  await expect(programmedCells).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});
