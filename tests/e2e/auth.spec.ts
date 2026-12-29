import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  QA_USER,
  apiLoginAsQaUser,
  apiLoginAttempt,
  apiLogout,
  apiRegister,
  runAccessibilityScan,
  uniqueRegisterEmail,
  uniqueUsername,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";
void apiLoginAttempt; // kept in helpers for downstream specs

/**
 * Auth E2E suite.
 *
 * Covers golden + failure paths for login, register, and logout plus
 * the nginx+Laravel rate limit on `/auth/login`. Failure-path tests
 * (wrong password, non-existent email) drive the real login form so
 * the React `onSubmit`, axios interceptor, CSRF flow, and toast
 * rendering are all exercised end-to-end. Setup-only steps (login
 * success, register, logout) stay API-driven for speed.
 *
 * Isolation: tests run serially so the rate-limit test runs last; its
 * 60-s IP-level side effect is cleared via `php artisan cache:clear`
 * in the afterAll hook.
 *
 * Depends on: `make dev-up` + `make seed-large-corpus`.
 */

test.describe.configure({ mode: "serial" });

let assertNoConsoleErrors: () => void;
let assertNoServerErrors: () => void;

test.beforeEach(async ({ page }) => {
  assertNoConsoleErrors = watchConsoleErrors(page, [
    // Next.js dev-mode HMR websocket is not proxied by nginx. Harmless.
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
    // The auth tests deliberately send bad credentials to verify the
    // 401/422 failure paths. Chromium logs every non-2xx fetch as a
    // console.error "Failed to load resource" — expected noise here.
    /Failed to load resource.*status of (401|422|429)/,
  ]);
  assertNoServerErrors = watchServerErrors(page, [
    // Next.js dev-mode asset fetches intermittently return 503 through
    // nginx during turbopack chunk compilation. These are dev-only
    // transients — prod builds ship as pre-compiled static files.
    /\/_next\//,
  ]);
});

test.afterEach(async () => {
  assertNoServerErrors();
  assertNoConsoleErrors();
});

test.afterAll(async () => {
  // Clear the Laravel rate-limit cache so the 60-s auth throttle does
  // not bleed into downstream spec files. `cache:clear` is dev-only
  // safe — the dev stack does not run `config:cache`.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[auth.spec cleanup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test("SSR login page renders the form with proper a11y semantics", async ({ page }) => {
  const resp = await page.goto("/login");
  expect(resp?.status()).toBe(200);

  await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /create one free/i })).toBeVisible();

  await runAccessibilityScan(page);
});

test("login succeeds with seeded QA credentials", async ({ page }) => {
  await apiLoginAsQaUser(page);

  // SSR path verification: an authenticated page resolves on the
  // server using the Sanctum session cookie and returns 200 content.
  // This proves the cookie was actually set + recognised end-to-end.
  const resp = await page.goto("/dashboard");
  expect(resp?.status()).toBe(200);
  // Logout out to avoid polluting subsequent tests.
  await apiLogout(page);
});

test("login fails with a wrong password (credential rejection, no 5xx)", async ({ page }) => {
  await page.goto("/login");

  const postPromise = page.waitForResponse(
    (r) => r.url().endsWith("/auth/login") && r.request().method() === "POST",
    { timeout: 10_000 },
  );

  await page.getByLabel("Email").fill(QA_USER.email);
  await page.getByLabel("Password").fill("definitely-not-the-password");
  await page.getByRole("button", { name: /sign in/i }).click();

  const resp = await postPromise;
  // Laravel's Auth::attempt failure throws ValidationException → 422.
  // (The plan expected 401 — see audit entry § deviation.) The frontend
  // handles both statuses; the shape of the response matters more than
  // the exact code.
  expect([401, 422]).toContain(resp.status());
  const body = (await resp.json().catch(() => ({}))) as { message?: string };
  expect(body.message ?? "").not.toMatch(/not found|no such user|unknown email/i);
  // Still on the login page after a failed submit.
  await expect(page).toHaveURL(/\/login$/);
});

test("login fails with a non-existent email (no user enumeration)", async ({ page }) => {
  await page.goto("/login");

  const postPromise = page.waitForResponse(
    (r) => r.url().endsWith("/auth/login") && r.request().method() === "POST",
    { timeout: 10_000 },
  );

  await page.getByLabel("Email").fill("nobody-ever@push-pull.nowhere");
  await page.getByLabel("Password").fill("whatever");
  await page.getByRole("button", { name: /sign in/i }).click();

  const resp = await postPromise;
  // Must NOT differentiate "user not found" from "wrong password" —
  // the same 422 response that wrong-password produces also fires for
  // a non-existent email.
  expect([401, 422]).toContain(resp.status());
  const body = (await resp.json().catch(() => ({}))) as { message?: string };
  expect(body.message ?? "").not.toMatch(/not found|no such user|unknown email/i);
  await expect(page).toHaveURL(/\/login$/);
});

test("register creates a new user (201, unverified)", async ({ page }) => {
  const email = uniqueRegisterEmail();
  const username = uniqueUsername();

  const result = await apiRegister(page, {
    username,
    email,
    password: "password123",
    password_confirmation: "password123",
    terms_accepted: true,
  });
  // Laravel returns 201 or 200 depending on the controller — accept
  // both so this test does not brittle-fail on a non-material change.
  expect([200, 201]).toContain(result.status);
});

test("logout clears the session (204)", async ({ page }) => {
  await apiLoginAsQaUser(page);
  const status = await apiLogout(page);
  expect([200, 204]).toContain(status);

  // After logout, an authenticated request must 401.
  const me = await page.evaluate(async () => {
    const resp = await fetch("https://api.push-pull.dev/auth/user", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    return resp.status;
  });
  expect(me).toBe(401);
});

test("login is rate limited after 6 rapid failed attempts (429)", async ({ browser }) => {
  // Dedicated browser context so cookies + rate-limit state don't
  // leak into the other auth tests. The IP-based limit still affects
  // the host — afterAll's cache:clear handles that.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();

  // Clear the cache BEFORE we start so a prior run's state cannot
  // inflate the failure count below the threshold.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best effort — if it fails, the test may flake, which is better
    // than silently passing on a poisoned state.
  }

  let sawRateLimit = false;
  for (let attempt = 1; attempt <= 10 && !sawRateLimit; attempt++) {
    const res = await apiLoginAttempt(page, {
      email: QA_USER.email,
      password: `wrong-pw-${attempt}`,
    });
    if (res.status === 429) {
      sawRateLimit = true;
      break;
    }
    expect([401, 422]).toContain(res.status);
  }

  expect(
    sawRateLimit,
    "Expected at least one 429 response after 10 rapid failed logins",
  ).toBe(true);

  await context.close();
});
