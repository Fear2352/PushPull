import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  QA_USER,
  runAccessibilityScan,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Forgot-Password / Reset-Password E2E suite — UI Polish Phase 3.3.
 *
 * Covers the browser surfaces of the two new auth routes:
 *   - /forgot-password — email input + generic success message.
 *     Anti-enumeration means "email exists" and "email does not exist"
 *     render an IDENTICAL success screen; the test asserts shape, not
 *     outcome.
 *   - /reset-password — reads token/email from query string, renders
 *     the 422 error inline when the token is bogus, links back to
 *     /forgot-password when the query is missing.
 *
 * Full tokenised happy path (end-to-end from forgot → email → reset →
 * logged-in session) is covered by the backend feature tests
 * `ForgotPasswordTest::test_notification_is_invoked_with_raw_token` +
 * `ResetPasswordTest::test_valid_token_resets_password_and_logs_user_in`,
 * which use `Notification::fake()` to capture the raw token without
 * parsing mail logs. Duplicating that in Playwright would require
 * grepping `storage/logs/laravel.log` for the embedded URL, which
 * breaks on log rotation and is slower. The backend suite already
 * pins the invariant; this spec pins the UI surface.
 *
 * Depends on: `make dev-up` (no seed corpus needed).
 */

test.describe.configure({ mode: "serial" });

let assertNoConsoleErrors: () => void;
let assertNoServerErrors: () => void;

test.beforeEach(async ({ page }) => {
  assertNoConsoleErrors = watchConsoleErrors(page, [
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
    // The reset-with-bad-token test deliberately triggers a 422.
    // The 401 is AuthContext's `/auth/user` session probe on mount
    // for unauthenticated visitors — same ignore auth.spec.ts uses.
    /Failed to load resource.*status of (401|422|429)/,
  ]);
  assertNoServerErrors = watchServerErrors(page, [/\/_next\//]);
});

test.afterEach(async () => {
  assertNoServerErrors();
  assertNoConsoleErrors();
});

test.afterAll(async () => {
  // Clear the Laravel rate-limit cache so progressive:auth counters
  // don't bleed into downstream spec files. Same pattern as auth.spec.ts.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch (err) {
    console.warn(
      "[forgot-password.spec cleanup] cache:clear failed:",
      (err as Error).message,
    );
  }
});

test("forgot-password page renders the form with proper a11y semantics", async ({
  page,
}) => {
  const resp = await page.goto("/forgot-password");
  expect(resp?.status()).toBe(200);

  await expect(page.getByRole("heading", { name: /reset it/i })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /send reset link/i }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /sign in/i })).toBeVisible();

  await runAccessibilityScan(page);
});

test("login page shows a 'Forgot password?' link that navigates to /forgot-password", async ({
  page,
}) => {
  await page.goto("/login");
  const link = page.getByRole("link", { name: /forgot password/i });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

test("submitting with the seeded QA email returns 204 and renders the generic success surface", async ({
  page,
}) => {
  // Use the seeded QA user so the backend finds a real user and
  // dispatches the notification — but the UI surface remains the
  // generic anti-enumeration message. Does NOT actually consume the
  // token (token lives in the mail log; this test only asserts the
  // 204 + rendered success state).
  await page.goto("/forgot-password");

  const postPromise = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/forgot-password") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );

  await page.getByLabel("Email").fill(QA_USER.email);
  await page.getByRole("button", { name: /send reset link/i }).click();

  const resp = await postPromise;
  expect(resp.status()).toBe(204);

  await expect(page.getByRole("heading", { name: /email sent/i })).toBeVisible();
  await expect(
    page.getByText(/if that email exists, a reset link has been sent/i),
  ).toBeVisible();
});

test("submitting with an unknown email renders the same success surface", async ({
  page,
}) => {
  await page.goto("/forgot-password");

  const postPromise = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/forgot-password") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );

  await page.getByLabel("Email").fill("ghost-never-existed@pushpull.test");
  await page.getByRole("button", { name: /send reset link/i }).click();

  const resp = await postPromise;
  // Same 204 as the known-email path — anti-enumeration.
  expect(resp.status()).toBe(204);

  await expect(page.getByRole("heading", { name: /email sent/i })).toBeVisible();
  await expect(
    page.getByText(/if that email exists, a reset link has been sent/i),
  ).toBeVisible();
});

test("forgot-password with a malformed email returns a 422 field error", async ({
  page,
}) => {
  await page.goto("/forgot-password");

  const postPromise = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/forgot-password") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );

  // The form renders `noValidate` so an invalid email-shape submits to
  // the backend and returns 422.
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: /send reset link/i }).click();

  const resp = await postPromise;
  expect(resp.status()).toBe(422);

  // Still on the form (NOT on the success surface).
  await expect(page.getByRole("button", { name: /send reset link/i })).toBeVisible();
});

test("/reset-password without token/email links back to /forgot-password", async ({
  page,
}) => {
  await page.goto("/reset-password");

  await expect(page.getByRole("heading", { name: /link broken/i })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /request a new link/i }),
  ).toHaveAttribute("href", "/forgot-password");
});

test("/reset-password with a bogus token renders the 422 inline error and stays on the form", async ({
  page,
}) => {
  const email = encodeURIComponent("alice@example.com");
  const fakeToken = "a".repeat(64);
  await page.goto(`/reset-password?token=${fakeToken}&email=${email}`);

  await expect(
    page.getByLabel("New password", { exact: true }),
  ).toBeVisible();

  const postPromise = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/reset-password") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );

  await page
    .getByLabel("New password", { exact: true })
    .fill("new-password-456");
  await page.getByLabel("Confirm new password").fill("new-password-456");
  await page.getByRole("button", { name: /reset password/i }).click();

  const resp = await postPromise;
  expect(resp.status()).toBe(422);

  // Inline error surface (the field is aliased to `email` on the
  // backend to collapse bad/expired/unknown; the UI renders the alert
  // inline above the submit button).
  await expect(
    page.getByText(/invalid or has expired/i),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password/);
});
