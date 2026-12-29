import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import { apiLoginAsQaUser } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 65 — closes MT-172 (HIGH; also closes MT-162) — follow
 * button on `/users/{u}/{followers|following}` lists hardcoded
 * `currentlyFollowing=false` for every row.
 *
 * Pre-fix: `FollowListClient` rendered `<UserListItem currentlyFollowing
 * ={false}/>` for every row because the list endpoints did not expose the
 * viewer's per-row follow state. Click → POST `/users/{u}/follow`
 * (idempotent, always 200), button label never toggled to "Unfollow".
 *
 * Post-fix:
 *   - Backend `FollowResource` projects an `is_following` boolean per
 *     row from an EXISTS subquery keyed on the auth viewer.
 *   - `FollowListClient` reads `u.is_following` instead of hardcoding
 *     `false`. The shared `useFollowMutation.toggle` then correctly
 *     issues POST when the row is NOT followed and DELETE when it is.
 *
 * Spec runs against the base `UserSeeder` follow graph (alice → bob,
 * alice → carol, bob → alice). qa-user is the auth viewer; the test
 * sets up qa-user → bob via API, then drives the UI on
 * `/users/alice/following`. Bob and carol both appear there because
 * alice follows them; bob's row shows "Unfollow" (qa-user follows bob),
 * carol's row shows "Follow" (qa-user doesn't follow carol). Clicking
 * Unfollow on bob's row must flip the label, persist across a reload,
 * and re-toggle correctly. Cleanup re-follows bob so the seeded state
 * is round-trip stable.
 *
 * Requires `make dev-up` + a fresh DB (alice, bob, carol seeded by
 * `UserSeeder`; qa-user created by `make seed-large-corpus`).
 */

const API_BASE = "https://api.push-pull.dev";

test.describe.configure({ mode: "serial", retries: 0 });

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch (err) {
    console.warn(
      "[follow-list-toggle.spec setup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test.afterAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // Best-effort.
  }
});

test("Follow list toggles per-row label + persists across reload", async ({
  page,
}) => {
  await apiLoginAsQaUser(page);

  // Setup: qa-user follows bob. POST is idempotent so this is safe to
  // run on top of any prior state. The DELETE in the test body will
  // flip it; the afterEach-style cleanup at the end re-applies it.
  await followViaApi(page, "bob");

  await page.goto("/users/alice/following");
  await page.waitForLoadState("networkidle");

  // Both bob and carol appear in alice's following list (per seeder).
  const bobRow = page.locator(".user-list-item").filter({ hasText: "@bob" });
  const carolRow = page
    .locator(".user-list-item")
    .filter({ hasText: "@carol" });
  await expect(bobRow).toBeVisible();
  await expect(carolRow).toBeVisible();

  // qa-user follows bob → bob's row shows "Unfollow" + aria-pressed=true.
  const bobButton = bobRow.locator("button");
  await expect(bobButton).toHaveText(/Unfollow/);
  await expect(bobButton).toHaveAttribute("aria-pressed", "true");

  // qa-user does NOT follow carol → carol's row shows "Follow" +
  // aria-pressed=false. This is the inverse half of the contract — pre-
  // fix carol's row would also show "Follow", indistinguishable from a
  // followed row, so locking down both halves catches a regression that
  // re-defaults `currentlyFollowing` to `false`.
  const carolButton = carolRow.locator("button");
  await expect(carolButton).toHaveText(/Follow/);
  await expect(carolButton).toHaveAttribute("aria-pressed", "false");

  // Click Unfollow on bob's row → label flips to "Follow" once the
  // mutation settles. The optimistic update fires immediately; the
  // settled state is what we assert against (post-fix invariant: the
  // server-truth is read from `is_following`, not hardcoded).
  await bobButton.click();
  await expect(bobButton).toHaveText(/Follow/);
  await expect(bobButton).toHaveAttribute("aria-pressed", "false");

  // Reload (force a network refetch) → state persists. This is the
  // anti-regression for MT-162's "the click PATH is wrong" half — a
  // pre-fix click POSTed an idempotent re-follow, so a reload would
  // have flipped the label BACK to "Unfollow". Post-fix the click
  // DELETEs and the reload reads the fresh `is_following=false`.
  await page.reload();
  await page.waitForLoadState("networkidle");
  const bobButtonAfterReload = page
    .locator(".user-list-item")
    .filter({ hasText: "@bob" })
    .locator("button");
  await expect(bobButtonAfterReload).toHaveText(/Follow/);
  await expect(bobButtonAfterReload).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // Re-toggle: Click Follow → label flips to "Unfollow". Verifies the
  // POST half of the toggle still works after the DELETE half.
  await bobButtonAfterReload.click();
  await expect(bobButtonAfterReload).toHaveText(/Unfollow/);
  await expect(bobButtonAfterReload).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Cleanup — already in the "qa-user follows bob" state from the
  // re-toggle above, but call POST explicitly for round-trip stability
  // in case a future edit changes the test order.
  await followViaApi(page, "bob");
});

async function followViaApi(
  page: import("@playwright/test").Page,
  username: string,
): Promise<void> {
  const result = await page.evaluate(
    async ({ apiBase, target }) => {
      const csrfResp = await fetch(`${apiBase}/sanctum/csrf-cookie`, {
        credentials: "include",
      });
      if (csrfResp.status !== 204 && csrfResp.status !== 200) {
        return { stage: "csrf", status: csrfResp.status };
      }
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      if (!match) return { stage: "xsrf-cookie", status: 0 };
      const xsrfToken = decodeURIComponent(match.split("=", 2)[1] ?? "");

      const resp = await fetch(`${apiBase}/users/${target}/follow`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken,
        },
      });
      return { stage: "follow", status: resp.status };
    },
    { apiBase: API_BASE, target: username },
  );

  expect(
    result.stage === "follow" && result.status === 200,
    `follow ${username} failed at ${result.stage}: status=${result.status}`,
  ).toBe(true);
}
