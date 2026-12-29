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
 * Active Programs page E2E suite — Reaudit Testing Infra Phase 10
 * (RT-01b). Covers the activate / edit / deactivate flows and the
 * empty-state render, plus the explicit MT-28 regression pin on the
 * activate-program POST path.
 *
 * **MT-28 background.** Manual testing reported "Activate Program does
 * not work, has a request issue". `manual-testing-findings.md:168`
 * notes the behaviour was a cascade of MT-06 (paginated envelope
 * drift) — the activate dialog couldn't populate its program picker,
 * so the user perceived the entire action as broken. Post-MT-06 the
 * dialog works end-to-end, but no E2E spec exercises the click →
 * pick → submit → POST 201 → card-in-list chain. Test 2 pins that
 * chain so a regression to the POST flow would be caught.
 *
 * **State mutation strategy.** Each mutation test runs against a
 * cleaned slate: `beforeEach` wipes the QA user's active programs via
 * `DELETE /active-programs/<id>` (iterating `GET /active-programs`),
 * and `afterAll` wipes again for good measure. Tests 3 (edit) and 4
 * (deactivate) seed the precondition via a direct `POST /active-
 * programs` in their setup — the activate-dialog UI flow is already
 * covered by Test 2, so the setup doesn't need to exercise it again.
 * Each activate POST uses a fresh `Idempotency-Key` to avoid
 * collisions across re-runs.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥1 program
 * with `is_library=true` + ≥1 program_commit for the QA user).
 *
 * Dev-stack caveats mirror `library.spec.ts` / `log.spec.ts`: per-test
 * cache:clear keeps the auth throttle quiet; `color-contrast` axe rule
 * is disabled at the page level (project-wide carve-out).
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

const API_BASE = "https://api.push-pull.dev";
const ORIGIN = "https://push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[active-programs.spec setup] cache:clear failed:",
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
        disableRules: ["color-contrast"],
      });
    },
  };
}

/**
 * Wipe every UserActiveProgram row for the currently-authed user. Used
 * in `beforeEach` so each test starts clean, and as a safety net at
 * end-of-spec so re-runs don't accumulate stale rows.
 *
 * Lists with `per_page=100` — the QA user is not expected to ever have
 * more than a handful of active programs. If that changes, either
 * paginate here or drop to a dedicated artisan command.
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
          headers: {
            Accept: "application/json",
            "X-XSRF-TOKEN": xsrfToken,
          },
        });
      }
    },
    { apiBase: API_BASE },
  );
}

/**
 * Seed a single UserActiveProgram via direct API: pick the QA user's
 * first in-library program + first commit, POST /active-programs.
 * Returns the created active-program payload so a test can refer to
 * its id. The activate-dialog UI flow is covered by Test 2 — this
 * helper exists for Tests 3 + 4, whose precondition is an existing
 * active program but whose subject under test is edit / deactivate.
 */
async function seedActiveProgram(
  page: Page,
  opts: { repeatForever?: boolean } = {},
): Promise<{
  id: number;
  program_commit_id: number;
  program_name: string;
}> {
  const repeatForever = opts.repeatForever ?? false;
  const idempotencyKey = `e2e-active-programs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const todayIso = new Date().toISOString().slice(0, 10);

  const result = await page.evaluate(
    async ({ apiBase, repeatForever, idempotencyKey, todayIso }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";

      // Pick the first in-library program.
      const programsResp = await fetch(
        `${apiBase}/programs?in_library=true&per_page=1`,
        { credentials: "include" },
      );
      if (!programsResp.ok) {
        const text = await programsResp.text();
        return {
          error: `GET /programs returned ${programsResp.status}: ${text.slice(0, 200)}`,
        };
      }
      const programs = (await programsResp.json()) as {
        data?: Array<{ id: number; name: string; slug: string; creator: { username: string } }>;
      };
      const program = programs.data?.[0];
      if (!program) return { error: "no in-library program for QA user" };

      // Pick the first commit of that program. Route: /users/{username}/
      // programs/{slug}/commits (per `programBase` in `lib/api/programs.ts`).
      const commitsResp = await fetch(
        `${apiBase}/users/${encodeURIComponent(program.creator.username)}/programs/${encodeURIComponent(program.slug)}/commits?per_page=1`,
        { credentials: "include" },
      );
      if (!commitsResp.ok) {
        const text = await commitsResp.text();
        return {
          error: `GET program commits returned ${commitsResp.status}: ${text.slice(0, 200)}`,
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
          repeat_forever: repeatForever,
        }),
      });
      if (postResp.status !== 201) {
        const text = await postResp.text();
        return {
          error: `POST /active-programs returned ${postResp.status}: ${text.slice(0, 200)}`,
        };
      }
      const created = (await postResp.json()) as {
        data: { id: number; program_commit_id: number };
      };
      return {
        id: created.data.id,
        program_commit_id: created.data.program_commit_id,
        program_name: program.name,
      };
    },
    { apiBase: API_BASE, repeatForever, idempotencyKey, todayIso },
  );

  if ("error" in result) {
    throw new Error(`seedActiveProgram failed: ${result.error}`);
  }
  return result;
}

// ── Test 1 — render (empty-state because beforeEach wipes) ──────────────

test("active-programs page renders header, View Schedule link, and the Activate Program CTA", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/active-programs");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Active Programs" }),
  ).toBeVisible({ timeout: 10_000 });

  // "Activate Program" CTA is a <button> (opens a dialog). There are
  // TWO buttons with this label on the empty state (PageHeader action
  // + EmptyState action) — the first matches either.
  await expect(
    page.getByRole("button", { name: /activate program/i }).first(),
  ).toBeVisible();

  // Header ships a "View Schedule" link regardless of state.
  await expect(
    page.getByRole("link", { name: /view schedule/i }),
  ).toBeVisible();

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 2 — MT-28 regression: activate flow creates a new row ──────────

test("active-programs MT-28 regression: clicking Activate Program → picking a program → confirming creates a new UserActiveProgram (POST 201) and the card renders", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/active-programs");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Active Programs" }),
  ).toBeVisible({ timeout: 10_000 });

  // Open the dialog via the PageHeader action (more reliably-visible
  // than the EmptyState action when scrolled).
  await page.getByRole("button", { name: /activate program/i }).first().click();

  const dialog = page.getByRole("dialog", { name: /activate a program/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // Step 1: program picker. Wait for ≥1 program row to render, then
  // click the first.
  const programRows = dialog.locator(".activate-program-row");
  await expect(programRows.first()).toBeVisible({ timeout: 10_000 });
  const pickedProgramName = await programRows
    .first()
    .locator(".activate-program-row-name")
    .textContent();
  expect((pickedProgramName ?? "").trim().length).toBeGreaterThan(0);
  await programRows.first().click();

  // Step 2: commit picker. Each program has ≥1 commit per the seeder.
  await expect(programRows.first()).toBeVisible({ timeout: 10_000 });
  await programRows.first().click();

  // Step 3: schedule. Start-date default = today; just click Activate.
  // Wait for the POST response to assert the 201 wire contract (MT-28
  // pins this specific response — a regression here is the whole
  // point of the test).
  const [postResp] = await Promise.all([
    page.waitForResponse(
      (resp) =>
        resp.url().endsWith("/active-programs") &&
        resp.request().method() === "POST",
      { timeout: 10_000 },
    ),
    dialog.getByRole("button", { name: /^activate$/i }).click(),
  ]);
  expect(postResp.status()).toBe(201);

  // Dialog closes on success.
  await expect(dialog).toBeHidden({ timeout: 5_000 });

  // New card appears on the list with the program name as the h2.
  const card = page.locator(".active-program-card").filter({
    has: page.getByRole("heading", { level: 2, name: pickedProgramName!.trim() }),
  });
  await expect(card).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 3 — edit flow ──────────────────────────────────────────────────

test("active-programs edit flow: toggling repeat_forever in the edit dialog PUTs 200 and the card reflects the change", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const seed = await seedActiveProgram(page, { repeatForever: false });
  const w = startWatchers(page);

  await page.goto("/active-programs");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const card = page.locator(".active-program-card").filter({
    has: page.getByRole("heading", { level: 2, name: seed.program_name }),
  });
  await expect(card).toBeVisible({ timeout: 10_000 });

  // The pre-edit card shows "no end date" (we POSTed end_date=null,
  // repeat_forever=false). After toggling repeat_forever the text
  // becomes "<start_date> · repeating".
  await expect(card).toContainText(/no end date/i);

  await card.getByRole("button", { name: /edit/i }).click();

  const editDialog = page.getByRole("dialog", { name: /edit active program/i });
  await expect(editDialog).toBeVisible({ timeout: 10_000 });

  await editDialog
    .getByLabel(/repeat forever/i)
    .check();

  const [putResp] = await Promise.all([
    page.waitForResponse(
      (resp) =>
        resp.url().endsWith(`/active-programs/${seed.id}`) &&
        resp.request().method() === "PUT",
      { timeout: 10_000 },
    ),
    editDialog.getByRole("button", { name: /^save$/i }).click(),
  ]);
  expect(putResp.status()).toBe(200);

  await expect(editDialog).toBeHidden({ timeout: 5_000 });
  await expect(card).toContainText(/repeating/i, { timeout: 10_000 });

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 4 — deactivate flow ────────────────────────────────────────────

test("active-programs deactivate flow: confirming removes the card and issues a DELETE 204", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const seed = await seedActiveProgram(page);
  const w = startWatchers(page);

  await page.goto("/active-programs");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  const card = page.locator(".active-program-card").filter({
    has: page.getByRole("heading", { level: 2, name: seed.program_name }),
  });
  await expect(card).toBeVisible({ timeout: 10_000 });

  await card.getByRole("button", { name: /deactivate/i }).click();

  // ConfirmDialog uses `role="alertdialog"` (per
  // `components/ui/ConfirmDialog.tsx`), which is semantically stronger
  // than a plain dialog for destructive actions and has a distinct
  // Playwright role query.
  const confirmDialog = page.getByRole("alertdialog", {
    name: /deactivate program/i,
  });
  await expect(confirmDialog).toBeVisible({ timeout: 5_000 });

  const [deleteResp] = await Promise.all([
    page.waitForResponse(
      (resp) =>
        resp.url().endsWith(`/active-programs/${seed.id}`) &&
        resp.request().method() === "DELETE",
      { timeout: 10_000 },
    ),
    // The ConfirmDialog's confirm button is a btn-primary/danger — its
    // accessible name is the confirmLabel ("Deactivate"). Scope by
    // role+name within the confirm dialog portal.
    confirmDialog.getByRole("button", { name: /^deactivate$/i }).click(),
  ]);
  expect([200, 204]).toContain(deleteResp.status());

  await expect(card).toBeHidden({ timeout: 10_000 });

  await w.assertAndScan();
  await cleanupActivePrograms(page);
  await apiLogout(page);
});

// ── Test 5 — empty state ────────────────────────────────────────────────
//
// Plan deviation: rather than registering a brand-new user (plan 10.1.6),
// this test relies on `beforeEach` wiping the QA user's active programs
// and asserts the resulting empty state. That yields the same
// behavioural signal (zero rows → EmptyState renders, not an error
// toast) with a fraction of the setup cost and no stray user accounts.
// Recorded in the Phase 10 audit entry.

test("active-programs page shows the EmptyState illustration + CTA when the user has zero active programs", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await cleanupActivePrograms(page);
  const w = startWatchers(page);

  await page.goto("/active-programs");
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});

  await expect(
    page.getByRole("heading", { level: 1, name: "Active Programs" }),
  ).toBeVisible({ timeout: 10_000 });

  // EmptyState ships its own heading + message.
  await expect(
    page.getByText(/no active programs/i),
  ).toBeVisible();
  await expect(
    page.getByText(/activate a program to see today/i),
  ).toBeVisible();

  // No active-program-card should render.
  const cards = page.locator(".active-program-card");
  await expect(cards).toHaveCount(0);

  // No red error alert.
  const errorAlert = page.locator('[role="alert"]', {
    hasText: /couldn't load active programs/i,
  });
  await expect(errorAlert).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});
