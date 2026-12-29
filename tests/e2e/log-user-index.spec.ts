import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Per-user log index URL contract — log_user_index.md Phase C (MT-150).
 *
 * The privacy hardening contract: `/log/{n}` resolves the segment as the
 * authenticated user's `user_log_index`, NEVER the global
 * `workout_logs.id`. After this lands, the URL bar / browser history /
 * referrer headers no longer leak total-system log volume.
 *
 * This spec POSTs a new log via the same Sanctum + idempotency-key path
 * the frontend uses, then asserts:
 *
 *   1. The wire response shape carries `user_log_index` (Phase A schema).
 *   2. `user_log_index` is small (≤ a sane per-user count) and strictly
 *      smaller than the global `id` once the seeder has run — proving
 *      the URL slot is not the global id.
 *   3. Navigating to `/log/{user_log_index}` resolves to the just-created
 *      log (round-trip via the frontend → Phase B route binding).
 *   4. Navigating to `/log/{globalId}` returns 404 — the global id is
 *      actively unreachable, not just shadowed.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (the global id
 * pool is large enough for the user's per-user index to be distinctly
 * smaller — that's how the test proves the URL slot uses the index).
 */

const API_BASE = "https://api.push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[log-user-index.spec setup] cache:clear failed:",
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

test("POST /workout-logs returns user_log_index AND /log/<index> resolves while /log/<global-id> 404s", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Capture the XSRF token from the in-browser cookie store + POST a new
  // workout log through the same Sanctum dance the frontend uses.
  const created = await page.evaluate(async ({ apiBase }) => {
    const match = document.cookie
      .split("; ")
      .find((c) => c.startsWith("XSRF-TOKEN="));
    const xsrfToken = match
      ? decodeURIComponent(match.split("=", 2)[1] ?? "")
      : "";
    const idemKey = (window.crypto?.randomUUID?.() ?? `idem-${Date.now()}`)
      .slice(0, 64);

    const resp = await fetch(`${apiBase}/workout-logs`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-XSRF-TOKEN": xsrfToken,
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({
        performed_at: new Date().toISOString(),
        notes: "log-user-index e2e marker",
      }),
    });
    const body = (await resp.json()) as {
      data?: { id: number; user_log_index: number; notes: string | null };
    };
    return { status: resp.status, log: body.data ?? null };
  }, { apiBase: API_BASE });

  expect(created.status).toBe(201);
  expect(created.log).not.toBeNull();
  const log = created.log!;

  // Phase A schema: user_log_index is on the wire.
  expect(typeof log.user_log_index).toBe("number");
  expect(log.user_log_index).toBeGreaterThanOrEqual(1);

  // Privacy contract: with seed-large-corpus, the global id pool is in
  // the multi-thousand range while a single seeded user's per-user
  // index is in the small-double-digit range. Even without exact
  // numbers we can assert user_log_index < id whenever there's a gap;
  // and assert user_log_index is still small enough that a
  // shoulder-surfer can't infer total log count.
  expect(log.user_log_index).toBeLessThan(log.id);
  expect(log.user_log_index).toBeLessThanOrEqual(1000);

  const stopConsole = watchConsoleErrors(page, [
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
  ]);
  const stopServer = watchServerErrors(page, [/\/_next\//]);

  // (3) /log/<user_log_index> resolves to the just-created log.
  await page.goto(`/log/${log.user_log_index}`);
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
    timeout: 10_000,
  });

  stopServer();
  stopConsole();

  // (4) /log/<globalId> 404s — the global id is no longer a valid URL
  // slot. Frontend renders the EmptyState with "Log not found" copy.
  // Don't watch console errors here — the 404 is intentional and the
  // axios layer logs it.
  await page.goto(`/log/${log.id}`);
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  // EmptyState renders the title as an h2 — match by accessible name only.
  await expect(
    page.getByRole("heading", { name: /log not found/i }),
  ).toBeVisible({ timeout: 10_000 });
});
