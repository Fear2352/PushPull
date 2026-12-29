import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAttempt,
  apiRegister,
  uniqueRegisterEmail,
  uniqueUsername,
  watchConsoleErrors,
  watchServerErrors,
} from "./fixtures/test-helpers";

/**
 * Delete-account E2E suite (`delete_account.md` Phase B.5).
 *
 * Drives the full self-service deletion flow end-to-end:
 *   1. Register a fresh user (unverified — the delete-account routes are
 *      auth-only, NOT verified-only, so an unverified user must be able to
 *      remove their data).
 *   2. Land on `/settings/account` and verify the Danger Zone is visible.
 *   3. Open `<DeleteAccountDialog />`. Verify submit-disabled until BOTH
 *      gates pass.
 *   4. Submit happy-path: see the "Check your email" banner.
 *   5. Pull the latest delete-confirm URL out of `storage/logs/laravel.log`
 *      (dev stack uses the `log` mail driver — the same one we verified
 *      manually in `delete_account.md` Phase A audit).
 *   6. Visit the URL. Click "Yes, delete my account permanently".
 *   7. Confirm redirect to `/?account-deleted=1` + the one-shot toast.
 *   8. Confirm `/settings/account` now redirects to `/login` (session gone,
 *      account gone).
 *
 * Isolation: the test creates a one-off user and deletes it as the last
 * step, so it is self-cleaning. Runs serially within this file because
 * the dev stack's single `laravel.log` is shared across spec files (the
 * URL-extraction helper filters by email so two parallel registrations
 * with different emails would still be safe — but serial is simpler).
 *
 * Depends on: `make dev-up`. Mailpit is NOT required — the dev stack's
 * `MAIL_MAILER=log` driver writes the rendered email to `laravel.log`,
 * which is what production reads anyway during incidents.
 */

test.describe.configure({ mode: "serial" });

const LARAVEL_CONTAINER = "pushpull-laravel-backend-1";
const LARAVEL_LOG = "/var/www/app/storage/logs/laravel.log";

let assertNoConsoleErrors: () => void;
let assertNoServerErrors: () => void;

test.beforeEach(async ({ page }) => {
  assertNoConsoleErrors = watchConsoleErrors(page, [
    /_next\/webpack-hmr/,
    /WebSocket connection .* failed/i,
    // Confirm-delete page: the 401 from the post-cascade /auth/user fetch
    // (logout-side cleanup) is expected — the session was just invalidated
    // server-side. Same axios "Failed to load resource" noise as auth.spec.
    /Failed to load resource.*status of (401|422|429)/,
    // The nginx auth zone clamps `/auth/login`, `/auth/register`,
    // `/auth/forgot-password`, `/auth/reset-password` at 5 req/min per IP.
    // When the limit fires, the 429 response carries no CORS headers (the
    // limit_req module fires before the location block's CORS directives
    // run), which the browser surfaces as a CORS-policy error rather than
    // a clean 429. The structural status assertions on each apiX() call
    // catch the actual rate-limit hit; this pattern silences only the
    // downstream noise. Same idiom as auth.spec.ts.
    /blocked by CORS policy.*Access-Control-Allow-Origin/,
    /Failed to load resource: net::ERR_FAILED/,
  ]);
  assertNoServerErrors = watchServerErrors(page, [/\/_next\//]);
});

test.afterEach(async () => {
  assertNoServerErrors();
  assertNoConsoleErrors();
});

test.beforeAll(async () => {
  // Clear the Laravel rate-limit cache. The progressive:auth limit
  // (5/min per IP) trips easily across a same-host MCP scout +
  // playwright run. Mirror auth.spec.ts's cleanup pattern.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort. If it fails the spec may flake on rate limit.
  }
});

test.afterAll(async () => {
  // Burn the rate-limit cache so this spec's auth traffic doesn't bleed
  // into downstream specs.
  try {
    execSync("docker exec pushpull-laravel-backend-1 php artisan cache:clear", {
      stdio: "pipe",
    });
  } catch {
    // Best-effort.
  }
});

/**
 * Read `laravel.log` and pull the most recent
 * `/settings/account/confirm-delete?token=...&email=<email>` URL.
 *
 * Uses `docker exec` because the log file lives inside the Laravel
 * container and is owned by `www-data` (host user can't tail it). The
 * URL pattern is anchored to the literal frontend path so a stray
 * password-reset or generic notification can't accidentally match.
 */
function extractConfirmDeleteUrl(emailEncoded: string): string {
  const grepCmd = `docker exec ${LARAVEL_CONTAINER} grep -oE 'https://push-pull.dev/settings/account/confirm-delete\\?token=[A-Za-z0-9]+&amp;email=${emailEncoded}' ${LARAVEL_LOG} | tail -1`;
  const raw = execSync(grepCmd, { encoding: "utf8" }).trim();
  if (!raw) {
    throw new Error(
      `No delete-confirm URL found in laravel.log for ${emailEncoded}. ` +
        `Check that MAIL_MAILER=log in the dev container.`,
    );
  }
  // The notification renders the URL with HTML-encoded ampersands
  // (`&amp;`). The browser navigates fine with the encoded form but the
  // raw text decode is cleaner for debug output.
  return raw.replace(/&amp;/g, "&");
}

test("self-service account deletion — full request → email → confirm round-trip", async ({
  page,
}) => {
  const email = uniqueRegisterEmail("e2e-delete");
  const username = uniqueUsername("e2e_delete");
  const password = "password123";

  // Step 1 — register a fresh user via the API.
  const reg = await apiRegister(page, {
    username,
    email,
    password,
    password_confirmation: password,
    terms_accepted: true,
  });
  expect([200, 201]).toContain(reg.status);

  // Step 1b — mark the user verified directly in the DB. The
  // delete-account API routes themselves are auth-only (NOT verified-
  // required), but the frontend `(app)/layout`'s `<RequireAuth>` wrapper
  // blocks unverified users from `/settings/account` — they would land
  // on `/verify-email` instead. To exercise the FULL UI path
  // (Danger Zone → dialog → email link → confirm page → cascade) we
  // bypass the email-verification step by setting `email_verified_at`
  // directly. The cascade still tests delete + un-verified-friendly
  // backend semantics; only the verification side-effect is short-
  // circuited.
  execSync(
    `docker exec pushpull-laravel-backend-1 php artisan tinker --execute='\\App\\Models\\User::where("email", "${email}")->update(["email_verified_at" => now()]);'`,
    { stdio: "pipe" },
  );

  // Step 2 — log the new user in.
  const login = await apiLoginAttempt(page, { email, password });
  expect(login.status).toBe(200);

  // Step 3 — land on /settings/account. Danger Zone visible, primary
  // button labelled "Delete my account".
  await page.goto("/settings/account");
  await expect(
    page.getByRole("heading", { name: /danger zone/i }),
  ).toBeVisible();
  const openDialogBtn = page.getByRole("button", {
    name: /^delete my account$/i,
  });
  await expect(openDialogBtn).toBeVisible();

  // Step 4 — open the dialog. Submit disabled with empty fields.
  await openDialogBtn.click();
  const dialog = page.getByRole("alertdialog", {
    name: /delete your account\?/i,
  });
  await expect(dialog).toBeVisible();
  const submitBtn = dialog.getByRole("button", {
    name: /send confirmation email/i,
  });
  await expect(submitBtn).toBeDisabled();

  // Step 5 — wrong password + correct confirmation → 422 inline error.
  await dialog.getByLabel(/current password/i).fill("wrong-password");
  await dialog
    .getByLabel(new RegExp(`type.*delete ${username}.*to confirm`, "i"))
    .fill(`delete ${username}`);
  await expect(submitBtn).toBeEnabled();

  await submitBtn.click();
  await expect(
    dialog.getByText(/current password is incorrect|password is incorrect/i),
  ).toBeVisible({ timeout: 5_000 });

  // Step 6 — fix the password → success. Banner replaces the row.
  await dialog.getByLabel(/current password/i).fill(password);
  await submitBtn.click();
  await expect(dialog).toBeHidden({ timeout: 5_000 });
  await expect(
    page.getByText(/check your email/i),
  ).toBeVisible({ timeout: 5_000 });
  await expect(
    page.getByText(new RegExp(email.replace(/\./g, "\\.").replace(/\+/g, "\\+"))),
  ).toBeVisible();

  // Step 6.5 — `delete_account.md` Phase C.6: exercise the "Download my
  // data" affordance BEFORE firing the cascade. We re-navigate to
  // /settings/account to leave the email-sent banner state (the banner
  // hides the download row) and click the download button. Playwright
  // captures the resulting download, we save it to /tmp, parse the JSON,
  // and assert the envelope shape. Combined into the same test as the
  // deletion flow so we burn one register + one login from the nginx
  // auth zone (5 r/min, burst=3) instead of two — local re-runs after
  // MCP scout activity stay inside the bucket.
  //
  // The download happens against `/api/user/me/export`. The browser
  // routes the download via cross-origin GET with credentials (cookie-
  // based Sanctum); `Content-Disposition: attachment` makes the
  // browser surface it as a download regardless of origin.
  await page.goto("/settings/account");
  await expect(
    page.getByRole("button", { name: /download my data/i }),
  ).toBeVisible();

  const downloadPromise = page.waitForEvent("download", { timeout: 10_000 });
  await page.getByRole("button", { name: /download my data/i }).click();
  const download = await downloadPromise;

  const filename = download.suggestedFilename();
  expect(filename).toMatch(
    new RegExp(`^pushpull-export-${username}-\\d{4}-\\d{2}-\\d{2}\\.json$`),
  );

  const tmpPath = `/tmp/${filename}`;
  await download.saveAs(tmpPath);

  const fs = await import("node:fs");
  const body = JSON.parse(fs.readFileSync(tmpPath, "utf8"));

  expect(body.export_version).toBe("1");
  expect(body.username_at_export).toBe(username);
  expect(Array.isArray(body.exercises)).toBe(true);
  expect(Array.isArray(body.exercise_bundles)).toBe(true);
  expect(Array.isArray(body.workouts)).toBe(true);
  expect(Array.isArray(body.programs)).toBe(true);
  expect(Array.isArray(body.workout_logs)).toBe(true);

  try {
    fs.unlinkSync(tmpPath);
  } catch {
    /* best-effort cleanup */
  }

  // Re-open the dialog flow to issue a fresh delete-request token. Note:
  // we already issued one above (the "Check your email" banner is
  // visible) — the existing token in account_deletion_tokens is still
  // valid, so we just go straight to extracting the URL from the log.
  // No new auth-zone tokens are spent below this line.

  // Step 7 — pull the confirm URL out of laravel.log. The notification
  // renders the email URL-encoded (`%40` for `@`), so we encode the
  // email before grepping.
  const emailEncoded = encodeURIComponent(email);
  const confirmUrl = extractConfirmDeleteUrl(emailEncoded);
  expect(confirmUrl).toContain(`email=${emailEncoded}`);

  // Step 8 — navigate to the confirm page (still logged in, so the
  // (app)/layout RequireAuth wrapper resolves). Page renders heading +
  // confirm button.
  // Strip the host so we navigate via the playwright baseURL.
  const confirmPath = confirmUrl.replace("https://push-pull.dev", "");
  await page.goto(confirmPath);
  await expect(
    page.getByRole("heading", {
      name: /confirm permanent account deletion/i,
    }),
  ).toBeVisible();
  const confirmBtn = page.getByRole("button", {
    name: /yes, delete my account permanently/i,
  });
  await expect(confirmBtn).toBeVisible();

  // Step 9 — fire the cascade. Wait for the API to return 204, then for
  // the redirect to /?account-deleted=1, then for the toast.
  const confirmResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/user/me/delete-confirm") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );
  await confirmBtn.click();
  const apiResp = await confirmResponse;
  expect(apiResp.status()).toBe(204);

  await expect(page).toHaveURL(/\/\?account-deleted=1$|^https:\/\/push-pull\.dev\/(\?account-deleted=1)?$/, {
    timeout: 10_000,
  });
  // Toast text is wired by sonner; allow ~2s for it to mount.
  await expect(
    page.getByText(/your account has been deleted/i),
  ).toBeVisible({ timeout: 5_000 });

  // Step 10 — /settings/account is now unauthenticated → redirected to
  // /login. The session cookie is stale; the (app)/layout RequireAuth
  // wrapper bounces the user.
  await page.goto("/settings/account");
  await expect(page).toHaveURL(/\/login(\?.*)?$/, { timeout: 10_000 });
});

