import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * MT-73 regression (UI Polish Phase 22) — Start log instantly.
 *
 * A user reading any workout asset page (own or others') can start a
 * new log in one click. The "Start log" button on WorkoutDetailClient
 * navigates to `/log/new?workout_id=…&workout_commit_id=…&owner=…&slug=…`,
 * seeding NewLogClient from the workout commit's block tree. This spec
 * pins that button → URL → seeded editor chain so the shortcut can't
 * silently regress into the old LogWorkoutDialog four-click flow.
 *
 * Depends on: `make dev-up` + at least one seeded workout in qa-user's
 * library with ≥1 commit.
 */

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

const API_BASE = "https://api.push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[start-log.spec setup] cache:clear failed:",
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

async function firstLibraryWorkout(
  page: import("@playwright/test").Page,
): Promise<{ slug: string; username: string } | null> {
  return page.evaluate(
    async ({ apiBase }) => {
      const resp = await fetch(
        `${apiBase}/workouts?in_library=true&per_page=1`,
        { credentials: "include" },
      );
      if (!resp.ok) return null;
      const body = (await resp.json()) as {
        data: Array<{ slug: string; creator: { username: string } }>;
      };
      const first = body.data[0];
      return first ? { slug: first.slug, username: first.creator.username } : null;
    },
    { apiBase: API_BASE },
  );
}

test("MT-73: workout detail 'Start log' button seeds /log/new with commit params", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);

  const workout = await firstLibraryWorkout(page);
  expect(
    workout,
    "expected at least one seeded workout in qa-user's library",
  ).not.toBeNull();

  await page.goto(`/users/${workout!.username}/workouts/${workout!.slug}`);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  const startLogButton = page.getByTestId("workout-start-log");
  await expect(startLogButton).toBeVisible({ timeout: 10_000 });
  await expect(startLogButton).toContainText(/start log/i);

  await startLogButton.click();

  // Assert redirect to /log/new with the required query params. The
  // commit id is opaque from the frontend but it must be a positive
  // integer — pin the owner/slug/workout_id structurally.
  await page.waitForURL(/\/log\/new\?/, { timeout: 10_000 });
  const url = new URL(page.url());
  expect(url.pathname).toBe("/log/new");
  expect(url.searchParams.get("owner")).toBe(workout!.username);
  expect(url.searchParams.get("slug")).toBe(workout!.slug);
  expect(Number(url.searchParams.get("workout_id"))).toBeGreaterThan(0);
  expect(Number(url.searchParams.get("workout_commit_id"))).toBeGreaterThan(0);

  // NewLogClient renders either the seeded editor (exercises from the
  // workout commit) OR an empty-state note when the commit has zero
  // exercises. Pin the page-level h1 which is always present.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
    timeout: 10_000,
  });

  stopServerWatch();
  stopConsoleWatch();
  await apiLogout(page);
});
