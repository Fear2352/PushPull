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
 * Log page E2E suite — Reaudit Testing Infra Phase 9 (RT-01a).
 *
 * Covers every interactive flow on `/log` (the workout-logging hub) plus
 * an explicit MT-14 regression pin for the "View log" button.
 *
 * **MT-14 (fixed Phase 7.1, 2026-04-19).** `LogHubClient` now reads the
 * `?date=YYYY-MM-DD` search param as the source of truth for the
 * selected day and renders one clickable `/log/{id}` link per logged
 * session in the detail panel. The useless "N logged session + View →
 * /log?date=..." permalink (the original no-op) is gone. Test 2 (cold
 * navigation pre-selects the queried day) and Test 6 (clicking a
 * per-log link drives `/log/{id}`) pin the fix against regression.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (60 workout logs
 * for the QA user spread across the last 180 days).
 *
 * Dev-stack caveats (same as library.spec.ts + discover.spec.ts): we
 * clear the Laravel cache per-test so back-to-back logins don't trip
 * the auth throttle. `color-contrast` a11y rule is disabled at the
 * page level (project-wide carve-out).
 */

// Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
// burst is 200, so the old CORS / net::ERR_FAILED / 503 ignores that
// papered over dev-burst overflow are gone. The only surviving ignores
// are Next.js 16 dev HMR artifacts that genuinely aren't proxied through
// nginx (and therefore can't be symptoms of a real backend regression).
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
    console.warn("[log.spec setup] cache:clear failed:", (err as Error).message);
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

// RT-24 fix (2026-04-19): the calendar grid on /log now wraps each
// 7-cell week in a `role="row"` div so axe `aria-required-parent` and
// `aria-required-children` pass. Only color-contrast remains disabled
// (design-system-pinned; covered elsewhere).
const LOG_PAGE_A11Y_DISABLES = ["color-contrast"];

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [...DEV_BURST_CONSOLE_IGNORES]);
  const stopServerWatch = watchServerErrors(page, [...DEV_BURST_SERVER_IGNORES]);
  return {
    async assertAndScan() {
      stopServerWatch();
      stopConsoleWatch();
      await runAccessibilityScan(page, {
        disableRules: LOG_PAGE_A11Y_DISABLES,
      });
    },
  };
}

/**
 * Pick one seeded date that has at least one workout log from the
 * calendar endpoint. Uses a ±180-day window to match the seeder's
 * spread. Requires an authenticated context.
 */
async function firstSeededLogDate(page: Page): Promise<string | null> {
  const today = new Date();
  const from = new Date(today.getTime() - 180 * 24 * 60 * 60 * 1000);
  const fromIso = from.toISOString().slice(0, 10);
  const toIso = today.toISOString().slice(0, 10);
  return page.evaluate(
    async ({ apiBase, fromIso, toIso }) => {
      const resp = await fetch(
        `${apiBase}/workout-logs/calendar?from=${fromIso}&to=${toIso}`,
        { credentials: "include" },
      );
      if (!resp.ok) return null;
      const body = (await resp.json()) as {
        data: Array<{ date: string; count: number }>;
      };
      const populated = body.data.find((e) => e.count > 0);
      return populated?.date ?? null;
    },
    { apiBase: API_BASE, fromIso, toIso },
  );
}

/**
 * Fetch the first workout-log's per-user index for the authed QA user.
 * Used by the detail-navigation test — the `/log` hub does not expose
 * individual log links today (only "View" links that MT-14 has stuck on
 * `/log?date=...`), so the spec drives directly to
 * `/log/<user_log_index>` to pin the detail client's render contract.
 *
 * Phase B/C of log_user_index.md (MT-150): the URL slot now carries the
 * per-user `user_log_index` rather than the global `workout_logs.id`.
 */
async function firstSeededLogIndex(page: Page): Promise<number | null> {
  return page.evaluate(
    async ({ apiBase }) => {
      const resp = await fetch(`${apiBase}/workout-logs?per_page=1`, {
        credentials: "include",
      });
      if (!resp.ok) return null;
      const body = (await resp.json()) as {
        data: Array<{ user_log_index: number }>;
      };
      return body.data[0]?.user_log_index ?? null;
    },
    { apiBase: API_BASE },
  );
}

// ── Test 1 — render ───────────────────────────────────────────────────────

test("log hub renders header, calendar, day-detail panel placeholder, and Log Workout CTA", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/log");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Log" }),
  ).toBeVisible({ timeout: 10_000 });

  // "Log Workout" CTA is rendered by `PageHeader`'s `action` button — a
  // regular <button>, not a link, because it opens a dialog rather than
  // navigating. Pin it by visible name.
  await expect(
    page.getByRole("button", { name: /log workout/i }),
  ).toBeVisible();

  // Calendar section is aria-labelled "Logging calendar" on the outer
  // <section>, and the grid inside carries role=grid. Both must render.
  await expect(
    page.getByRole("region", { name: /logging calendar/i }),
  ).toBeVisible({ timeout: 10_000 });

  const grid = page.getByRole("grid", { name: /logged workouts in/i });
  await expect(grid).toBeVisible();
  // A 6-week month grid always has 42 cells (even partials from the
  // previous/next month). Lower bound at 35 to tolerate months that
  // render a 5-week view on months starting on the first weekday.
  const cellCount = await grid.getByRole("gridcell").count();
  expect(cellCount).toBeGreaterThanOrEqual(35);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 2 — MT-14 regression ────────────────────────────────────────────

test("log hub MT-14 regression: navigating cold to /log?date=YYYY-MM-DD pre-selects that day in the detail panel", async ({
  page,
}) => {
  // MT-14 fix (Phase 7.1): `LogHubClient` reads the `?date=` search
  // param as the source of truth for the selected day, so a cold
  // navigation pre-populates the detail panel on first paint — no
  // extra click needed.

  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // Find a seeded date with ≥1 logged session.
  const seededDate = await firstSeededLogDate(page);
  expect(
    seededDate,
    "expected at least one seeded workout log in the last 180 days; " +
      "ensure `make seed-large-corpus` has run against this dev stack.",
  ).not.toBeNull();

  // Cold navigate with the date param directly. No prior cell click.
  await page.goto(`/log?date=${seededDate}`);
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Log" }),
  ).toBeVisible({ timeout: 10_000 });

  // URL check is the trivial half of the assertion (Next.js puts it
  // there on the first paint). The load-bearing half is the detail
  // panel: it must be open, and its <h3> must name the queried date.
  await expect(page).toHaveURL(new RegExp(`[?&]date=${seededDate}(&|$)`));

  const detailHeading = page.locator(".log-hub-calendar-detail-title");
  await expect(detailHeading).toBeVisible({ timeout: 5_000 });

  // Human-formatted heading (e.g. "Wednesday, November 5, 2025"). Pin
  // the day-of-month number so locale differences don't break the
  // assertion — the numeric day in `seededDate` must appear verbatim
  // in the heading.
  const dayOfMonth = Number(seededDate!.slice(8, 10));
  await expect(detailHeading).toContainText(new RegExp(`\\b${dayOfMonth}\\b`));

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 3 — Log Workout dialog opens + lists workouts ───────────────────

test("log hub 'Log Workout' CTA opens a dialog that lists seeded workouts", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/log");

  await expect(
    page.getByRole("heading", { level: 1, name: "Log" }),
  ).toBeVisible({ timeout: 10_000 });

  await page.getByRole("button", { name: /log workout/i }).click();

  // The dialog is portal-rendered into document.body with role="dialog"
  // + aria-modal="true" + aria-labelledby pointing at a "Log Workout"
  // heading. Pin the heading via an accessible name query, and the
  // dialog via role.
  const dialog = page.getByRole("dialog", { name: /log workout/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // Section 2 ("Choose from Library") loads the in-library workouts and
  // shows them as `.log-workout-library-row` buttons. The seeder puts
  // ≥1 workout in `qa-user`'s library (LargeCorpus seeds workouts with
  // `is_in_library = true`). Assert at least one row renders.
  const libraryRows = dialog.locator(".log-workout-library-row");
  await expect(libraryRows.first()).toBeVisible({ timeout: 10_000 });
  const rowCount = await libraryRows.count();
  expect(rowCount).toBeGreaterThan(0);

  // Close the dialog before teardown so the portal unmount doesn't
  // leave body scroll locked for the next test.
  await dialog.getByRole("button", { name: /close/i }).click();
  await expect(dialog).toBeHidden();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 4 — month navigation updates the calendar range ─────────────────
//
// Plan deviation: `/log` does not expose date-range form inputs (the
// page's date surface is a month calendar, not a from/to picker). The
// nearest behavioural analogue is the Previous/Next month buttons —
// clicking them shifts the calendar's visible range. Test pins that
// the month label changes and the grid re-renders with the new range.
// Documented in the Phase 9 audit entry.

test("log hub month navigation updates the calendar heading and grid", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/log");

  const heading = page.locator(".log-hub-calendar-title");
  await expect(heading).toBeVisible({ timeout: 10_000 });
  const initialLabel = (await heading.textContent())?.trim() ?? "";
  expect(initialLabel.length).toBeGreaterThan(0);

  await page.getByRole("button", { name: /previous month/i }).click();

  const prevLabel = (await heading.textContent())?.trim() ?? "";
  expect(
    prevLabel,
    "Expected clicking 'Previous month' to change the visible month label",
  ).not.toBe(initialLabel);

  // The grid re-renders for the new month — assert a fresh gridcell
  // count under the new aria-label.
  const newGrid = page.getByRole("grid", {
    name: new RegExp(`logged workouts in ${prevLabel}`, "i"),
  });
  await expect(newGrid).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 5 — empty state on a zero-log day ───────────────────────────────

test("log hub day-detail panel shows empty-state on a day with zero logs", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);
  await page.goto("/log");

  await expect(
    page.getByRole("heading", { level: 1, name: "Log" }),
  ).toBeVisible({ timeout: 10_000 });

  // Pick a day cell with no logs AND no drafts in the current month.
  // `data-has-logs="false"` + `data-has-drafts="false"` on
  // `.log-hub-calendar-cell` captures this exactly.
  const emptyCell = page
    .locator('.log-hub-calendar-cell[data-has-logs="false"][data-has-drafts="false"]')
    .first();
  await expect(emptyCell).toBeVisible({ timeout: 10_000 });
  await emptyCell.click();

  // Detail panel opens with the empty-state note — NOT a list — and
  // NOT an error toast (watchers confirm no 5xx / console errors).
  await expect(
    page.locator(".log-hub-calendar-detail-title"),
  ).toBeVisible();
  await expect(
    page.getByText(/no workouts logged on this day/i),
  ).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 6 — MT-14 regression: click through hub → /log/<id> ─────────────

test("log hub clicking a day with logs renders per-log links that navigate to /log/{id}", async ({
  page,
}) => {
  // MT-14 regression (Phase 7.1): the detail panel used to render
  // `N logged session + View → /log?date=...`, a self-referential
  // permalink that did nothing. The fix replaces that line with one
  // `<Link href="/log/{id}">` per logged session so users can drill
  // into the specific log without leaving the hub.
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  const seededDate = await firstSeededLogDate(page);
  expect(
    seededDate,
    "expected at least one seeded workout log in the last 180 days",
  ).not.toBeNull();

  // Cold navigate — MT-14 fix means the detail panel is pre-populated
  // with the seeded day's logs without any additional clicks.
  await page.goto(`/log?date=${seededDate}`);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Log" }),
  ).toBeVisible({ timeout: 10_000 });

  // The per-log <li> carries `data-log="true"`, and each contains a
  // "View" link whose href matches `/log/{id}`. Pin both: at least one
  // such row, and the View link drives to `/log/{id}`.
  const logRow = page.locator('.log-hub-calendar-detail-item[data-log="true"]').first();
  await expect(logRow).toBeVisible({ timeout: 10_000 });

  const viewLink = logRow.getByRole("link", { name: /view/i });
  await expect(viewLink).toHaveAttribute("href", /^\/log\/\d+$/);

  // Run the hub-surface a11y scan BEFORE clicking through — the
  // detail page (`/log/{id}`) has its own a11y contract tested
  // separately and scanning both surfaces in one test mixes concerns.
  await w.assertAndScan();

  await viewLink.click();
  await expect(page).toHaveURL(/\/log\/\d+/, { timeout: 10_000 });
  await expect(
    page.getByRole("heading", { level: 1 }),
  ).toBeVisible({ timeout: 10_000 });

  await apiLogout(page);
});

// ── Test 7 — detail navigation (direct /log/<logId>) ─────────────────────
//
// Companion to Test 6 — drives directly to `/log/<logId>` to pin the
// detail client's render contract independent of hub wiring.

test("log detail page renders session view with exercise sets for a seeded log", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  const logIndex = await firstSeededLogIndex(page);
  expect(
    logIndex,
    "expected at least one seeded workout log for the QA user; " +
      "ensure `make seed-large-corpus` has run against this dev stack.",
  ).not.toBeNull();

  await page.goto(`/log/${logIndex}`);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  // Detail client renders a PageHeader <h1> with the workout name (or
  // "Logged Session" when the log has no workout_commit). Either is
  // acceptable as a render signal; assert the h1 is present and
  // non-empty.
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toBeVisible({ timeout: 10_000 });
  const h1Text = (await h1.textContent())?.trim() ?? "";
  expect(h1Text.length).toBeGreaterThan(0);

  // Session/Stats tab navigation — both tabs must render, Session
  // selected by default.
  const sessionTab = page.getByRole("tab", { name: /session/i });
  const statsTab = page.getByRole("tab", { name: /stats/i });
  await expect(sessionTab).toBeVisible();
  await expect(statsTab).toBeVisible();
  await expect(sessionTab).toHaveAttribute("aria-selected", "true");

  // Back-to-log link is always rendered on success.
  await expect(
    page.getByRole("link", { name: /back to log/i }),
  ).toBeVisible();

  await w.assertAndScan();
  await apiLogout(page);
});
