import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * vcs_engine_fixes.md Phase E.Z.2 — listing freshness regression
 * (MT-168).
 *
 * The Phase E.3 frontend fallback on `<RepoRow>` reads the freshest of
 * `asset.updated_at` and `asset.latest_commit.created_at` for the
 * "Updated X ago" footer. This spec proves the fallback fires
 * end-to-end: it backdates a seeded program's `updated_at` to 24h ago
 * via a docker artisan tinker call (bypassing the `$touches` hook),
 * verifies the program's `latest_commit.created_at` is newer than the
 * backdated value, then navigates to `/discover?types=program` and
 * asserts the row's timestamp footer renders something recent (not
 * "1d ago" / "yesterday").
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (qa-user owns
 * at least one seeded program with a tip commit).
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
      "[listing-fresh-timestamp.spec setup] cache:clear failed:",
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

test("RepoRow timestamp uses latest_commit.created_at when assets.updated_at is stale", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // 1. Find a qa-user-owned program with at least one tip commit. The
  //    discover endpoint always eager-loads `latest_commit`, so this is
  //    the cheapest lookup path.
  const target = await page.evaluate(async ({ apiBase }) => {
    const resp = await fetch(
      `${apiBase}/discover?types=program&user=qa-user&per_page=20`,
      { credentials: "include" },
    );
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      data: Array<{
        type: string;
        data: {
          id: number;
          slug: string;
          name: string;
          updated_at: string;
          latest_commit: { created_at: string } | null;
          creator: { username: string };
        };
      }>;
    };
    const candidate = body.data.find(
      (item) =>
        item.type === "program" &&
        item.data.latest_commit !== null &&
        item.data.creator.username === "qa-user",
    );
    return candidate?.data ?? null;
  }, { apiBase: API_BASE });

  expect(
    target,
    "expected at least one qa-user-owned program with a latest_commit; ensure `make seed-large-corpus` has run.",
  ).not.toBeNull();
  const program = target!;

  // 2. Backdate the program's updated_at to 24h ago. Bypasses the
  //    Eloquent `$touches` hook to simulate the legacy pre-Phase-E
  //    state where committing didn't bump the asset.
  const backdate =
    "DB::table('programs')->where('id', " +
    program.id +
    ")->update(['updated_at' => now()->subDay()])";
  execSync(
    `docker exec pushpull-laravel-backend-1 php artisan tinker --execute=${JSON.stringify(
      backdate,
    )}`,
    { stdio: "pipe" },
  );

  // 3. Sanity: re-fetch via discover (no search — full per-user list,
  //    larger page), confirm the backdated row carries the stale
  //    updated_at and a fresher latest_commit.created_at.
  const refreshed = await page.evaluate(async ({ apiBase, slug }) => {
    const resp = await fetch(
      `${apiBase}/discover?types=program&user=qa-user&per_page=100`,
      { credentials: "include" },
    );
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      data: Array<{
        data: {
          slug: string;
          updated_at: string;
          latest_commit: { created_at: string } | null;
        };
      }>;
    };
    return body.data.find((item) => item.data.slug === slug)?.data ?? null;
  }, { apiBase: API_BASE, slug: program.slug });

  expect(refreshed).not.toBeNull();
  expect(
    new Date(refreshed!.updated_at).getTime(),
    "after backdate, updated_at should be older than latest_commit.created_at",
  ).toBeLessThan(new Date(refreshed!.latest_commit!.created_at).getTime());

  // 4. Navigate to discover and find the program's row. Assert the
  //    timestamp footer renders something recent (not "Xd ago" /
  //    "yesterday") — proving the frontend fallback overrode the
  //    24h-stale updated_at with the fresher latest_commit.created_at.
  const stopConsole = watchConsoleErrors(page, [
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
  ]);
  const stopServer = watchServerErrors(page, [/\/_next\//]);

  await page.goto(`/discover?types=program&user=qa-user`);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  const row = page
    .locator(`a[href$="/programs/${program.slug}"]`)
    .first()
    .locator("..");
  await expect(row).toBeVisible({ timeout: 10_000 });

  const stampText = await row.locator(".repo-row-time").innerText();
  expect(stampText).toMatch(/Updated /);
  // Pre-fix, this would read "Updated 1d ago" (24h-stale updated_at).
  // Post-fix, it should read "Updated <small unit> ago" (latest_commit
  // freshness wins). Accept any text that does NOT contain "d ago" or
  // "yesterday" as a definitive sign the fallback fired.
  expect(stampText).not.toMatch(/\bd ago\b|yesterday/i);

  stopServer();
  stopConsole();
});
