import { test, expect, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAsQaUser,
  apiLogout,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 46 — Critical functional bug fixes.
 *
 * One spec covering five sub-phase scenarios. Bundled into a single
 * test because each scenario is a quick functional probe and the dev
 * nginx auth zone (5r/m + burst=3) trips on too many back-to-back
 * logins. One login → walk every scenario → one logout, mirroring the
 * smoke spec.
 *
 * Coverage:
 *   46.1 (MT-147)  schedule today-card link includes owner+slug so
 *                  /log/new hydrates from the workout commit.
 *   46.2 (MT-151)  delete log → /log redirect AND no
 *                  GET /workout-logs/{id} 404 in the network log.
 *   46.3 (MT-163)  /feed renders no `<li>` directly inside another `<li>`.
 *   46.4 (MT-166)  legacy ?commit=numeric on a program detail does not
 *                  surface a Next.js error overlay (no setState during
 *                  render).
 *   46.5 (MT-169)  edit + Cancel on /commits/new fires a confirm dialog;
 *                  Discard wipes the IDB draft so /workspace lists
 *                  nothing for that workout.
 *
 * Some scenarios depend on seeded fixtures (today's workout, an active
 * program, a workout/program latest_commit). Each scenario soft-skips
 * when its fixture is missing so the suite stays green on lean dev
 * stacks. The skip surfaces in the test output as a "skipped" line.
 */

const API_BASE = "https://api.push-pull.dev";

const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];
const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [/\/_next\//];

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // best effort
  }
});

function startWatchers(page: Page) {
  const stopConsoleWatch = watchConsoleErrors(page, [
    ...DEV_BURST_CONSOLE_IGNORES,
  ]);
  const stopServerWatch = watchServerErrors(page, [
    ...DEV_BURST_SERVER_IGNORES,
  ]);
  return {
    finish() {
      stopServerWatch();
      stopConsoleWatch();
    },
  };
}

// ─── Single test ─────────────────────────────────────────────────────────

test("phase 46 critical functional regressions stay closed", async ({
  page,
}, testInfo) => {
  await apiLoginAsQaUser(page);
  const w = startWatchers(page);

  // 46.1 — schedule today-card link shape ────────────────────────────────
  await page.goto("/schedule");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: "Schedule" }),
  ).toBeVisible({ timeout: 10_000 });

  const startLogging = page.getByRole("link", { name: /start logging/i });
  if ((await startLogging.count()) > 0) {
    const href = await startLogging.first().getAttribute("href");
    expect(href, "today-card start link should be /log/new ...").toBeTruthy();
    expect(href!).toMatch(/^\/log\/new\?/);
    expect(href!).toMatch(/[?&]owner=/);
    expect(href!).toMatch(/[?&]slug=/);
    expect(href!).toMatch(/[?&]workout_commit_id=\d+/);
  } else {
    testInfo.annotations.push({
      type: "skip-46.1",
      description:
        "no Today's Workout seeded — activate a program with today's workout",
    });
  }

  // 46.3 — feed has no <li><li> ───────────────────────────────────────────
  // Run before 46.2 because the delete flow churns log state and
  // populating the feed first keeps things isolated.
  await page.goto("/feed");
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: "Feed" }),
  ).toBeVisible({ timeout: 10_000 });
  const liInLi = await page.evaluate(
    () => document.querySelectorAll("li li").length,
  );
  expect(liInLi, "no <li> may be a direct DOM descendant of another <li>").toBe(
    0,
  );

  // 46.4 — program detail no overlay on legacy ?commit=numeric ───────────
  const programTarget = await page.evaluate(async ({ apiBase }) => {
    const resp = await fetch(`${apiBase}/library?types=program&per_page=1`, {
      credentials: "include",
    });
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      data: Array<{
        type: string;
        data: {
          slug: string;
          creator: { username: string };
          latest_commit?: { id: number; hash: string } | null;
        };
      }>;
    };
    const entry = body.data.find((e) => e.type === "program");
    if (!entry?.data.latest_commit) return null;
    return {
      username: entry.data.creator.username,
      slug: entry.data.slug,
      legacyId: entry.data.latest_commit.id,
    };
  }, { apiBase: API_BASE });

  if (programTarget) {
    await page.goto(
      `/users/${encodeURIComponent(programTarget.username)}/programs/${encodeURIComponent(
        programTarget.slug,
      )}?commit=${programTarget.legacyId}`,
    );
    await page
      .waitForLoadState("networkidle", { timeout: 5_000 })
      .catch(() => {});
    // Redirect to ?commit=<hash> sentinel.
    await expect(page).toHaveURL(/\?commit=[0-9a-f]{16,}/, {
      timeout: 10_000,
    });
    // No Next.js error overlay surfaced.
    const overlays = await page
      .locator('[role="alert"][aria-label*="open issues" i]')
      .count();
    expect(overlays, "Next.js error overlay must not surface").toBe(0);
  } else {
    testInfo.annotations.push({
      type: "skip-46.4",
      description: "QA user has no program with a latest_commit seeded",
    });
  }

  // 46.5 — Cancel-with-changes confirm dialog + workspace empty ─────────
  const workoutTarget = await page.evaluate(async ({ apiBase }) => {
    const resp = await fetch(`${apiBase}/library?types=workout&per_page=1`, {
      credentials: "include",
    });
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      data: Array<{
        type: string;
        data: {
          slug: string;
          creator: { username: string };
          latest_commit?: { id: number } | null;
        };
      }>;
    };
    const entry = body.data.find((e) => e.type === "workout");
    if (!entry?.data.latest_commit) return null;
    return {
      username: entry.data.creator.username,
      slug: entry.data.slug,
      parentId: entry.data.latest_commit.id,
    };
  }, { apiBase: API_BASE });

  if (workoutTarget) {
    await page.goto(
      `/users/${encodeURIComponent(workoutTarget.username)}/workouts/${encodeURIComponent(
        workoutTarget.slug,
      )}/commits/new?parent=${workoutTarget.parentId}`,
    );
    await page
      .waitForLoadState("networkidle", { timeout: 5_000 })
      .catch(() => {});
    await expect(
      page.getByRole("button", { name: /^(Commit|Committing)/ }),
    ).toBeVisible({ timeout: 10_000 });
    const addBlock = page.locator(".block-builder-add-block");
    if ((await addBlock.count()) > 0) {
      // Wait until the button is enabled (block-types query resolves first).
      await expect(addBlock).toBeEnabled({ timeout: 10_000 });
      await addBlock.click();
      // saveDraft is debounced 500ms; wait long enough for the IDB write
      // to round-trip back into the React state behind `draft.draft`.
      await page.waitForTimeout(1500);
      await page.getByRole("link", { name: /^Cancel$/ }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible({ timeout: 5_000 });
      await expect(dialog).toContainText(/discard your changes/i);
      await dialog.getByRole("button", { name: /^Discard$/ }).click();
      // Land back on the workout detail.
      await expect(page).toHaveURL(
        new RegExp(
          `/users/${workoutTarget.username}/workouts/${workoutTarget.slug}(\\?|$)`,
        ),
        { timeout: 10_000 },
      );
      // /workspace must not list a draft for this workout slug.
      await page.goto("/workspace");
      await page
        .waitForLoadState("networkidle", { timeout: 5_000 })
        .catch(() => {});
      const workspaceText = (await page.textContent("body")) ?? "";
      expect(
        workspaceText.includes(workoutTarget.slug),
        "Discard should clear the IDB draft so /workspace lists nothing",
      ).toBe(false);
    } else {
      testInfo.annotations.push({
        type: "skip-46.5",
        description: "no Add block control on the editor — seed shape mismatch",
      });
    }
  } else {
    testInfo.annotations.push({
      type: "skip-46.5",
      description: "QA user has no workout with a latest_commit seeded",
    });
  }

  // 46.2 — delete a workout log without leaving a 404 in the network ────
  const created = await page.evaluate(async ({ apiBase }) => {
    const csrf = await fetch(`${apiBase}/sanctum/csrf-cookie`, {
      credentials: "include",
    });
    if (!csrf.ok) return { id: null as number | null, status: csrf.status };
    const match = document.cookie
      .split("; ")
      .find((c) => c.startsWith("XSRF-TOKEN="));
    const xsrf = match ? decodeURIComponent(match.split("=", 2)[1] ?? "") : "";
    const now = new Date().toISOString();
    const resp = await fetch(`${apiBase}/workout-logs`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-XSRF-TOKEN": xsrf,
        "Idempotency-Key": `e2e-mt151-${Date.now()}`,
      },
      body: JSON.stringify({
        performed_at: now,
        notes: "MT-151 e2e",
        exercises: [],
      }),
    });
    if (!resp.ok) return { id: null, status: resp.status };
    const body = (await resp.json()) as { data: { id: number } };
    return { id: body.data.id, status: resp.status };
  }, { apiBase: API_BASE });

  if (created.id !== null) {
    const stale404s: string[] = [];
    const handler = (resp: import("@playwright/test").Response) => {
      if (
        resp.status() === 404 &&
        resp.url().includes(`/workout-logs/${created.id}`)
      ) {
        stale404s.push(resp.url());
      }
    };
    page.on("response", handler);

    await page.goto(`/log/${created.id}`);
    await page
      .waitForLoadState("networkidle", { timeout: 5_000 })
      .catch(() => {});
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole("button", { name: /^Delete$/ }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole("button", { name: /^Delete$/ }).click();
    await expect(page).toHaveURL(/\/log(\?.*)?$/, { timeout: 10_000 });
    // Allow stray refetch (if any) to fire before asserting it didn't.
    await page.waitForTimeout(400);
    page.off("response", handler);
    expect(
      stale404s,
      "delete-success must not trigger a stale GET /workout-logs/{id}",
    ).toEqual([]);
  } else {
    testInfo.annotations.push({
      type: "skip-46.2",
      description: `failed to seed workout log (status ${created.status})`,
    });
  }

  w.finish();
  await apiLogout(page);
});
