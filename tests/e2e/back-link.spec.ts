import { execSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { apiLoginAsQaUser, apiLogout } from "./fixtures/test-helpers";

/**
 * UI Polish Phase 25.2 regression test — MT-81 BackLink canonical
 * adoption.
 *
 * Phase 15 introduced `<BackLink />` — a canonical top-of-page affordance
 * that renders a muted `.back-link` anchor with a Lucide `<ArrowLeft />`
 * icon, icon-baseline-aligned with the label.
 *
 * Phase 25.2 closes the gap by migrating seven non-canonical back-link
 * call-sites that the Phase 15 sweep missed:
 *   - auth layout footer ("← Back to home page" → HTML entity arrow)
 *   - `/forgot-password` success branch ("Back to sign in" — text-only)
 *   - `/reset-password` main form footer ("Back to Sign in" — text-only)
 *   - FollowList PageHeader actions ("← Back to profile")
 *   - 3× ExerciseStatsDetailClient (ChevronLeft back-link)
 *   - `/log/new` error branch (ChevronLeft back-link)
 *   - `/log/{logId}` detail bottom (ChevronLeft back-link)
 *
 * Post-fix every site renders `.back-link` with the Lucide
 * `lucide-arrow-left` SVG child. This spec walks the publicly reachable
 * surface + one authed surface (FollowList) and enforces the invariant.
 *
 * Phase 56 extension (MT-148 + MT-149): the `/log/{id}` page had a
 * regression — its BackLink was rendered at the bottom of the page
 * (under the exercises list). Phase 56 moves it above `<PageHeader>`,
 * matching every other surface. The MT-148 sub-finding dropped the
 * placeholder per-log Stats tab + its "Phase 18" copy. The new test at
 * the end of this file pins both invariants.
 */

async function expectBackLink(
  page: Page,
  labelPattern: RegExp,
): Promise<void> {
  const link = page.getByRole("link", { name: labelPattern }).first();
  await expect(link).toBeVisible();
  await expect(link).toHaveClass(/back-link/);
  // Lucide ArrowLeft renders as `<svg class="lucide lucide-arrow-left ...">`.
  // The canonical affordance must use ArrowLeft (not ChevronLeft / HTML
  // entity arrow / text-only).
  const hasArrowLeft = await link
    .locator("svg.lucide-arrow-left")
    .count()
    .then((n) => n > 0);
  expect(hasArrowLeft).toBe(true);
}

test.beforeAll(() => {
  try {
    execSync(
      "docker exec pushpull-laravel-backend-1 php artisan cache:clear",
      { stdio: "pipe" },
    );
  } catch {
    // Best-effort cache clear to keep progressive:auth throttle off
    // our back — tests will still run if the container name drifts.
  }
});

test.describe("BackLink canonical adoption (MT-81)", () => {
  test("auth footer, forgot-password, reset-password render canonical back-links", async ({
    page,
  }) => {
    // Unauthenticated path — auth layout footer renders on every
    // /login, /register, /forgot-password, /reset-password page.
    await page.goto("/login");
    await expectBackLink(page, /back to home page/i);

    await page.goto("/forgot-password");
    await expectBackLink(page, /back to home page/i);

    // The /reset-password link-missing branch renders when the query
    // string omits `token`/`email`; the main form renders when both are
    // present. We drive the latter by passing dummy values — the form
    // renders, carrying the `BackLink href="/login" label="sign in"`.
    await page.goto(
      "/reset-password?token=dummy&email=qa@pushpull.local",
    );
    await expectBackLink(page, /back to sign in/i);
  });

  test("forgot-password success state surfaces the Back-to-sign-in BackLink", async ({
    page,
  }) => {
    await page.goto("/forgot-password");
    // Fill a well-formed email and submit — the backend returns 204
    // regardless of whether the address matches a real user (anti-
    // enumeration). The success branch renders `<BackLink href="/login"
    // label="sign in" />`.
    await page.getByLabel("Email").fill("nope-does-not-exist@example.com");
    await page.getByRole("button", { name: /send reset link/i }).click();
    await expectBackLink(page, /back to sign in/i);
  });

  test("FollowList PageHeader action slot renders a canonical BackLink", async ({
    page,
  }) => {
    await apiLoginAsQaUser(page);
    await page.goto("/users/qa-user/following");
    await expectBackLink(page, /back to profile/i);
    await apiLogout(page);
  });

  test("Phase 56 — /log/{id} renders the BackLink at the top + drops the Stats tab (MT-148, MT-149)", async ({
    page,
  }) => {
    await apiLoginAsQaUser(page);

    // Find a real workout log id by hitting the API from inside the
    // browser context (uses the session cookies set by apiLogin). The
    // QA seeder always materialises at least one log on the qa-user
    // account; the spec just needs a stable id to drive `/log/{id}`.
    const logId = await page.evaluate(async () => {
      const resp = await fetch(
        "https://api.push-pull.dev/workout-logs?per_page=1",
        { credentials: "include" },
      );
      const json = (await resp.json()) as {
        data?: Array<{ id: number }>;
      };
      return json?.data?.[0]?.id ?? null;
    });
    expect(logId, "qa-user must have at least one workout log").not.toBeNull();

    await page.goto(`/log/${logId}`);
    await expectBackLink(page, /back to log/i);

    // 56.Z.1 — the back-link sits in the first 200 px of the page
    // (above-the-fold). The MT-149 regression had it at the bottom of
    // a long scroll surface.
    const backLink = page.getByRole("link", { name: /back to log/i }).first();
    const top = await backLink.evaluate(
      (el) => el.getBoundingClientRect().top,
    );
    expect(
      top,
      `Phase 56 — /log/${logId} BackLink top=${top} should be in the first 200 px`,
    ).toBeLessThan(200);

    // 56.Z.2 — the placeholder "Stats" tab + its "Phase 18" copy were
    // dropped (MT-148). The page now exposes only the Session view; the
    // global "/stats" surface is reached via the header "View your stats"
    // button (a `<Link>`, not a `<button role="tab">`).
    expect(
      await page.getByRole("tab", { name: /stats/i }).count(),
      "MT-148 — Stats tab role must be removed",
    ).toBe(0);
    expect(
      await page.getByText(/Full muscle heatmap lands in Phase 18/i).count(),
      "MT-148 — internal Phase 18 copy must not ship to users",
    ).toBe(0);

    await apiLogout(page);
  });
});
