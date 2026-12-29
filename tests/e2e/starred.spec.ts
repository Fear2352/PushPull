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
 * Starred page E2E suite — Reaudit Testing Infra Phase 13 (RT-01e).
 *
 * Covers the `/starred` hub: render + filter chips + unstar flow +
 * persistence across reload + star-from-detail-page reflects back into
 * /starred + empty state + pagination.
 *
 * **State strategy.** Every test starts from a known baseline — the QA
 * user's entire starred list is wiped via paginated `DELETE` calls in
 * `unstarAllAsQaUser`, and each test re-stars exactly what it needs.
 * This keeps specs re-runnable (next run starts clean regardless of
 * whether the previous run crashed mid-test). Empty-state (Test 5) uses
 * the same teardown-to-zero path on the QA user rather than a fresh
 * registration: `/user/starred` sits behind `verified` middleware, so a
 * freshly-registered unverified user is bounced before the empty-state
 * can render — torn-down QA stays on the happy path.
 *
 * **Test 3 deviation — star via detail page, not /discover.** The plan
 * phrased this as "click star from /discover". AssetCard on /discover
 * does not render an inline StarButton — the star toggle lives on the
 * asset detail page (ExerciseDetailClient.tsx et al.). The spec routes
 * via `/discover → asset title click → detail page → StarButton → /starred`
 * to exercise the intended contract: "starring anywhere reflects back
 * into /starred". Documented in the Phase 13 audit entry.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus` (≥30 exercises
 * in the QA user's library, needed for Test 6's 25-star pagination
 * seeding).
 */

// Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): dev nginx api-zone
// burst is 200, so the old CORS / net::ERR_FAILED / 503 ignores are gone.
// Only surviving ignores are Next.js 16 dev HMR artifacts.
const DEV_BURST_CONSOLE_IGNORES: readonly RegExp[] = [
  /_next\/webpack-hmr/,
  /WebSocket connection .* failed/i,
];

const DEV_BURST_SERVER_IGNORES: readonly RegExp[] = [
  /\/_next\//,
];

const API_BASE = "https://api.push-pull.dev";

const STARRED_A11Y_DISABLES = ["color-contrast"];

// Retries=2 to absorb occasional nginx api-zone / Laravel progressive-
// throttle flakes that can hit a back-to-back run before the leaky
// bucket drains. This spec is the heaviest E2E in the suite (~500+
// requests total across 6 tests — star/unstar seeding + /starred
// render + teardown unstars stack fast), so the retry window is wider
// here than in the other Phase 12+ specs. The tests themselves are
// deterministic — they seed a known starred-state and assert on it —
// so a retry only re-rolls the rate-limit luck, not the test content.
test.describe.configure({ mode: "serial", retries: 2 });

test.beforeAll(async () => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[starred.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
  // Pre-drain for back-to-back `make qa-e2e-filter` resilience. The
  // prior run may have left the nginx api-zone bucket saturated; 5 s
  // at the spec's 100 req/s refill rate buys 500 tokens of headroom
  // which comfortably covers the heaviest test (Test 6 = ~150 reqs).
  await new Promise((r) => setTimeout(r, 5000));
});

test.beforeEach(async () => {
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
  // 2 s drain between tests — this spec fires ~60-150 requests per
  // test (star seeding + /starred render + teardown unstars), and
  // back-to-back `make qa-e2e-filter` runs can stack enough residual
  // api-zone bucket pressure to flake the next run's first login or
  // first star batch despite the cache clear. 2 s refills the api-zone
  // leaky bucket comfortably (100/s * 2 s = 200 tokens, which covers
  // the heaviest test's peak burst).
  await new Promise((r) => setTimeout(r, 2000));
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
        disableRules: STARRED_A11Y_DISABLES,
      });
    },
  };
}

/**
 * Wipe every starred entry for the currently-authed user by paginating
 * `GET /user/starred` and `DELETE`ing each row's canonical star route.
 * Bounded by a 50-iteration safety cap (≥2500 stars removed before
 * giving up) so a pathologically-large list can't hang the test run.
 *
 * **Burst resilience.** Each fetch is wrapped in try/catch — a single
 * nginx 503 surfaces as a `TypeError: Failed to fetch` at the browser
 * fetch layer (the 503 skips `add_header Access-Control-Allow-Origin`,
 * so CORS rejects before the status is readable). Catching + continuing
 * lets the teardown ride out a transient burst instead of aborting the
 * whole test. A lingering fetch-error count is logged so a leak of
 * stale stars is still visible in the run log.
 */
async function unstarAllAsQaUser(page: Page): Promise<void> {
  const unhandled = await page.evaluate(
    async ({ apiBase }) => {
      let errors = 0;
      try {
        await fetch(`${apiBase}/sanctum/csrf-cookie`, {
          credentials: "include",
        });
      } catch {
        errors++;
      }
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";

      const typeToPath: Record<string, string> = {
        exercise: "exercises",
        exercise_bundle: "exercise-bundles",
        workout: "workouts",
        program: "programs",
      };

      for (let iteration = 0; iteration < 50; iteration++) {
        let items: Array<{
          type: string;
          item: { slug: string; creator: { username: string } };
        }> = [];
        try {
          const resp = await fetch(
            `${apiBase}/user/starred?per_page=50`,
            { credentials: "include" },
          );
          if (!resp.ok) return errors;
          const body = (await resp.json()) as {
            data?: typeof items;
          };
          items = body.data ?? [];
        } catch {
          errors++;
          continue;
        }
        if (items.length === 0) return errors;
        for (const star of items) {
          const path = typeToPath[star.type];
          if (!path) continue;
          try {
            await fetch(
              `${apiBase}/users/${encodeURIComponent(star.item.creator.username)}/${path}/${encodeURIComponent(star.item.slug)}/star`,
              {
                method: "DELETE",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  "X-XSRF-TOKEN": xsrfToken,
                },
              },
            );
          } catch {
            errors++;
          }
        }
      }
      return errors;
    },
    { apiBase: API_BASE },
  );
  if (unhandled > 0) {
    console.warn(
      `[starred.spec unstarAllAsQaUser] ${unhandled} fetch(es) failed — likely nginx api-zone 503s; teardown continued.`,
    );
  }
}

/**
 * POST a star on the given user/exercise pair as the currently-authed
 * user. Returns the HTTP status so callers can assert expected outcomes
 * (201 Created, 409 if already starred, etc.).
 */
async function starExerciseViaApi(
  page: Page,
  username: string,
  slug: string,
): Promise<number> {
  return page.evaluate(
    async ({ apiBase, username, slug }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";
      const resp = await fetch(
        `${apiBase}/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/star`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": xsrfToken,
          },
        },
      );
      return resp.status;
    },
    { apiBase: API_BASE, username, slug },
  );
}

/**
 * Batch-star N exercises in a single `page.evaluate` round-trip. Fetches
 * the CSRF cookie once and reuses the XSRF token across every POST —
 * avoids the per-call CSRF refresh that would double request volume
 * and trip the nginx api-zone burst in the pagination test.
 *
 * **Burst resilience.** Each POST is wrapped in a single-retry-after-
 * 400ms guard: a transient nginx 503 surfaces as `Failed to fetch` via
 * the CORS stack (503 skips `add_header Access-Control-Allow-Origin`).
 * The retry lets the leaky-bucket refill past the one-call deficit
 * without failing the entire batch. If the retry also throws, the
 * status is recorded as 0 and the batch continues.
 */
async function starExercisesBatchViaApi(
  page: Page,
  targets: ReadonlyArray<{ username: string; slug: string }>,
): Promise<number[]> {
  return page.evaluate(
    async ({ apiBase, targets }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";
      const results: number[] = [];
      const post = async (t: { username: string; slug: string }) => {
        return fetch(
          `${apiBase}/users/${encodeURIComponent(t.username)}/exercises/${encodeURIComponent(t.slug)}/star`,
          {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-XSRF-TOKEN": xsrfToken,
            },
          },
        );
      };
      for (const t of targets) {
        let status = 0;
        try {
          const resp = await post(t);
          status = resp.status;
        } catch {
          await new Promise((r) => setTimeout(r, 400));
          try {
            const resp = await post(t);
            status = resp.status;
          } catch {
            status = 0;
          }
        }
        results.push(status);
      }
      return results;
    },
    { apiBase: API_BASE, targets: [...targets] },
  );
}

/**
 * Count the authed user's current stars via `GET /user/starred`. Used
 * by the empty-state + pagination tests to assert the pre-condition.
 */
async function countStars(page: Page): Promise<number> {
  return page.evaluate(async ({ apiBase }) => {
    const resp = await fetch(
      `${apiBase}/user/starred?per_page=1`,
      { credentials: "include" },
    );
    if (!resp.ok) return -1;
    const body = (await resp.json()) as { meta?: { total?: number } };
    return body.meta?.total ?? 0;
  }, { apiBase: API_BASE });
}

/**
 * Fetch the first N entries from the QA user's exercise library. Used
 * as the source of starrable targets for Tests 1, 2, 4, and 6.
 */
async function firstNLibraryExercises(
  page: Page,
  n: number,
): Promise<Array<{ name: string; slug: string; username: string }>> {
  // Library + Filter Rework Phase A (2026-04-24) retired `GET /exercises`
  // in favour of the unified `GET /library` route. Filter for exercises
  // via `types=exercise` and unwrap the discriminated-union `{type,
  // data}` envelope back to the flat exercise rows this helper returns.
  const result = await page.evaluate(
    async ({ apiBase, n }) => {
      const resp = await fetch(
        `${apiBase}/library?types=exercise&is_library=true&per_page=${n}`,
        { credentials: "include" },
      );
      if (!resp.ok) return { error: `GET /library -> ${resp.status}` };
      const body = (await resp.json()) as {
        data?: Array<{
          type: string;
          data: { name: string; slug: string; creator: { username: string } };
        }>;
      };
      return {
        exercises: (body.data ?? [])
          .filter((row) => row.type === "exercise")
          .map((row) => ({
            name: row.data.name,
            slug: row.data.slug,
            username: row.data.creator.username,
          })),
      };
    },
    { apiBase: API_BASE, n },
  );
  if ("error" in result) {
    throw new Error(`firstNLibraryExercises failed: ${result.error}`);
  }
  return result.exercises;
}

// ── Test 1 — render (≥1 starred item) ────────────────────────────────────

test("starred page renders header, filter tabs, and a grid of starred cards", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);

  const seeds = await firstNLibraryExercises(page, 3);
  expect(
    seeds.length,
    "expected ≥3 exercises in the QA user's library",
  ).toBeGreaterThanOrEqual(3);
  for (const ex of seeds) {
    const status = await starExerciseViaApi(page, ex.username, ex.slug);
    expect([200, 201]).toContain(status);
  }

  const w = startWatchers(page);

  await page.goto("/starred");

  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });

  // Filter chips. Phase F: starred mounts <UnifiedFilterPanel> — the
  // legacy role="tablist" chip group became role="group" with
  // role="checkbox" chips. All 4 types are "checked" by default
  // (omitting the `?type=` URL param = "all types"); the aria-label
  // on the outer region is "Asset types".
  const filterChips = page.getByRole("group", { name: /asset types/i });
  await expect(filterChips).toBeVisible();
  await expect(
    filterChips.getByRole("checkbox", { checked: true }),
  ).toHaveCount(4);

  // Each seeded exercise should surface as an unstar button with
  // the matching aria-label.
  for (const ex of seeds) {
    await expect(
      page.getByRole("button", {
        name: new RegExp(`^unstar ${ex.name}$`, "i"),
      }),
    ).toBeVisible({ timeout: 10_000 });
  }

  await w.assertAndScan();
  await unstarAllAsQaUser(page);
  await apiLogout(page);
});

// ── Test 2 — unstar removes the card (with reload persistence) ───────────

test("clicking unstar removes the card from the grid and the removal persists across reload", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);

  const seeds = await firstNLibraryExercises(page, 2);
  expect(seeds.length).toBeGreaterThanOrEqual(2);
  for (const ex of seeds) {
    await starExerciseViaApi(page, ex.username, ex.slug);
  }

  const w = startWatchers(page);

  await page.goto("/starred");

  const firstUnstar = page.getByRole("button", {
    name: new RegExp(`^unstar ${seeds[0].name}$`, "i"),
  });
  const secondUnstar = page.getByRole("button", {
    name: new RegExp(`^unstar ${seeds[1].name}$`, "i"),
  });
  await expect(firstUnstar).toBeVisible({ timeout: 10_000 });
  await expect(secondUnstar).toBeVisible();

  await firstUnstar.click();

  // Optimistic update removes the card synchronously; the toast is a
  // secondary signal. Wait for the button to disappear as the primary
  // assertion.
  await expect(firstUnstar).toHaveCount(0, { timeout: 10_000 });
  await expect(secondUnstar).toBeVisible();

  // Reload — the unstar must have hit the backend, not just the DOM.
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(firstUnstar).toHaveCount(0);
  await expect(secondUnstar).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await unstarAllAsQaUser(page);
  await apiLogout(page);
});

// ── Test 3 — star via the detail page reflects back into /starred ────────

test("starring an asset from its detail page (routed via /discover) surfaces it on /starred", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);

  // Pick any seeded exercise — the QA user can star their own assets
  // in this VCS model (star is a per-user bookmark, not ownership).
  const [target] = await firstNLibraryExercises(page, 1);
  expect(target).toBeTruthy();

  const w = startWatchers(page);

  // Visit /discover first to exercise the "from discover" framing —
  // we don't interact with /discover itself because AssetCard has no
  // inline star toggle (see spec header). The act of visiting proves
  // the /discover page renders without knocking the auth context over.
  await page.goto("/discover");
  await expect(
    page.getByRole("heading", { level: 1, name: /discover/i }),
  ).toBeVisible({ timeout: 10_000 });

  // Navigate to the exercise detail page via its canonical repo URL.
  await page.goto(
    `/users/${encodeURIComponent(target.username)}/exercises/${encodeURIComponent(target.slug)}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: target.name }),
  ).toBeVisible({ timeout: 10_000 });

  // Click the StarButton. Its aria-label is "Star" when not yet
  // starred, "Unstar" after. There is exactly one StarButton on the
  // detail page header; if more than one ever appears, narrow by role.
  const starButton = page.getByRole("button", { name: /^star$/i }).first();
  await expect(starButton).toBeVisible({ timeout: 10_000 });
  await starButton.click();

  // Once the mutation commits, aria-label flips to Unstar.
  await expect(
    page.getByRole("button", { name: /^unstar$/i }).first(),
  ).toBeVisible({ timeout: 10_000 });

  await page.goto("/starred");
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^unstar ${target.name}$`, "i"),
    }),
  ).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await unstarAllAsQaUser(page);
  await apiLogout(page);
});

// ── Test 4 — star persists across reload ─────────────────────────────────

test("a starred asset persists across a full page reload", async ({ page }) => {
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);

  const [target] = await firstNLibraryExercises(page, 1);
  await starExerciseViaApi(page, target.username, target.slug);

  const w = startWatchers(page);

  await page.goto("/starred");
  const unstarButton = page.getByRole("button", {
    name: new RegExp(`^unstar ${target.name}$`, "i"),
  });
  await expect(unstarButton).toBeVisible({ timeout: 10_000 });

  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(unstarButton).toBeVisible({ timeout: 10_000 });

  await w.assertAndScan();
  await unstarAllAsQaUser(page);
  await apiLogout(page);
});

// ── Test 5 — empty state on a fresh user ─────────────────────────────────

test("a user with zero stars sees the empty state on /starred", async ({
  page,
}) => {
  // Using the QA user + full teardown rather than a fresh register.
  // `/user/starred` sits behind `verified` middleware (api.php:192) and
  // fresh users are unverified until the verification email flow runs,
  // so a freshly-registered user gets bounced at /starred. Teardown-
  // to-zero on the QA user exercises the same empty-state render path
  // the frontend uses for any verified user who has never starred.
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);
  expect(await countStars(page)).toBe(0);

  const w = startWatchers(page);

  await page.goto("/starred");

  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });

  // Empty-state comes from `<EmptyState>` in StarredClient.tsx.
  await expect(
    page.getByRole("heading", { level: 2, name: /no starred assets/i }),
  ).toBeVisible();
  await expect(
    page.getByText(/star an exercise, bundle, workout, or program/i),
  ).toBeVisible();

  // No unstar buttons render in the empty state.
  await expect(page.getByRole("button", { name: /^unstar /i })).toHaveCount(0);

  await w.assertAndScan();
  await apiLogout(page);
});

// ── Test 6 — pagination / load-more ──────────────────────────────────────

test("pagination surfaces a Load more button once the QA user has > 20 stars and clicking it loads more cards", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);
  await unstarAllAsQaUser(page);

  // Back-end default per-page for the paginator is 20. Seed 25 so a
  // second page exists. Batch through a single `page.evaluate` so the
  // CSRF cookie is fetched once + every POST reuses the token —
  // otherwise the per-call `GET /sanctum/csrf-cookie` doubles request
  // volume and pushes past the nginx api-zone burst mid-test.
  const seeds = await firstNLibraryExercises(page, 25);
  expect(
    seeds.length,
    "expected ≥25 exercises in the QA user's library to seed a ≥2-page starred list",
  ).toBeGreaterThanOrEqual(25);
  const seedStatuses = await starExercisesBatchViaApi(page, seeds);
  const successCount = seedStatuses.filter(
    (s) => s === 200 || s === 201,
  ).length;
  expect(
    successCount,
    `expected ≥21 of 25 star POSTs to succeed (got ${successCount}); burst-retry fallback runs on transient 503, but too many 0/5xx suggests a real regression`,
  ).toBeGreaterThanOrEqual(21);
  expect(await countStars(page)).toBeGreaterThanOrEqual(21);

  const w = startWatchers(page);

  await page.goto("/starred");

  await expect(
    page.getByRole("heading", { level: 1, name: "Starred" }),
  ).toBeVisible({ timeout: 10_000 });

  // Wait for the first page of cards to arrive — the infinite query
  // resolves async, and counting too eagerly returns 0. Poll until at
  // least 10 unstar buttons are present (we seeded ≥25, and the backend
  // default per_page is 20, so the first page should render 10-20).
  await expect
    .poll(
      async () =>
        page.getByRole("button", { name: /^unstar /i }).count(),
      {
        message:
          "expected the /starred first page to render at least 10 cards",
        timeout: 10_000,
      },
    )
    .toBeGreaterThanOrEqual(10);

  const firstPageCount = await page
    .getByRole("button", { name: /^unstar /i })
    .count();
  expect(firstPageCount).toBeLessThanOrEqual(20);

  const loadMore = page.getByRole("button", { name: /load more/i });
  await expect(loadMore).toBeVisible({ timeout: 10_000 });

  await loadMore.click();

  // After clicking Load more, more cards render — count should strictly
  // grow vs. the first page.
  await expect
    .poll(
      async () =>
        page.getByRole("button", { name: /^unstar /i }).count(),
      {
        message: "expected the Load more click to render additional cards",
        timeout: 10_000,
      },
    )
    .toBeGreaterThan(firstPageCount);

  await w.assertAndScan();
  await unstarAllAsQaUser(page);
  await apiLogout(page);
});
