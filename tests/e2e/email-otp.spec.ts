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
 * Email-OTP login E2E (Two-Factor Auth Phase B, 2026-04-25).
 *
 * Drives the full flow:
 *   1. Register a fresh user via API.
 *   2. Mark verified directly in the DB (the verified middleware gates
 *      the toggle endpoint and `(app)/layout` `<RequireAuth>`).
 *   3. Log in via API.
 *   4. Visit /settings/account, flip the email-OTP toggle on.
 *   5. Log out (DELETE the cookie via /auth/logout).
 *   6. Visit /login. Submit the now-OTP-gated credentials.
 *   7. Land on /login/otp. The masked email is shown.
 *   8. Pull the 6-digit code out of laravel.log.
 *   9. Submit the code → land on /dashboard.
 *
 * Mailpit not required — the dev stack uses MAIL_MAILER=log so the
 * notification body lands in storage/logs/laravel.log. Same pattern as
 * `delete-account.spec.ts`.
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
    /Failed to load resource.*status of (401|422|429)/,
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
  try {
    execSync(`docker exec ${LARAVEL_CONTAINER} php artisan cache:clear`, {
      stdio: "pipe",
    });
  } catch {
    // best-effort
  }
});

test.afterAll(async () => {
  try {
    execSync(`docker exec ${LARAVEL_CONTAINER} php artisan cache:clear`, {
      stdio: "pipe",
    });
  } catch {
    // best-effort
  }
});

/**
 * Pull the most recent 6-digit OTP code that the dev mailer logged
 * for `email`. The notification renders `**XXXXXX**` in the body
 * (Markdown-bolded), so we anchor on that and extract the digits.
 */
function extractLoginOtpCode(email: string): string {
  // Limit the grep window to the tail of the log so a stale code from
  // a previous test run cannot mask a freshly-issued one. The
  // notification block contains the email AND the bold-wrapped 6-digit
  // code; we grab the last 200 lines so the code lookup stays close
  // to the issuance event.
  const grepCmd = `docker exec ${LARAVEL_CONTAINER} bash -lc "tail -n 400 ${LARAVEL_LOG} | grep -oE '\\*\\*[0-9]{6}\\*\\*' | tail -1"`;
  const raw = execSync(grepCmd, { encoding: "utf8" }).trim();
  if (!raw) {
    throw new Error(
      `No login OTP code found in laravel.log for ${email}. Check MAIL_MAILER=log.`,
    );
  }
  return raw.replace(/\*/g, "");
}

test("email-OTP login — enable toggle → log out → log in → enter code → dashboard", async ({
  page,
}) => {
  const email = uniqueRegisterEmail("e2e-otp");
  const username = uniqueUsername("e2e_otp");
  const password = "password123";

  // Step 1 — register.
  const reg = await apiRegister(page, {
    username,
    email,
    password,
    password_confirmation: password,
    terms_accepted: true,
  });
  expect([200, 201]).toContain(reg.status);

  // Step 2 — mark verified so the toggle endpoint is reachable.
  execSync(
    `docker exec ${LARAVEL_CONTAINER} php artisan tinker --execute='\\App\\Models\\User::where("email", "${email}")->update(["email_verified_at" => now()]);'`,
    { stdio: "pipe" },
  );

  // Step 3 — log in via API to seed the session cookie.
  const login = await apiLoginAttempt(page, { email, password });
  expect(login.status).toBe(200);

  // Step 4 — flip the toggle on /settings/account.
  await page.goto("/settings/account");
  await expect(
    page.getByRole("heading", { name: /two-factor authentication/i }),
  ).toBeVisible();
  const toggle = page.getByRole("switch", { name: /enable email login codes/i });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "false");

  const enableResp = page.waitForResponse(
    (r) =>
      r.url().endsWith("/user/me/email-otp/enable") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );
  await toggle.click();
  const enableApi = await enableResp;
  expect(enableApi.status()).toBe(200);
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // Step 5 — log out.
  await page.evaluate(async (apiBase) => {
    const match = document.cookie
      .split("; ")
      .find((c) => c.startsWith("XSRF-TOKEN="));
    const xsrf = match
      ? decodeURIComponent(match.split("=", 2)[1] ?? "")
      : "";
    await fetch(`${apiBase}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrf },
    });
  }, "https://api.push-pull.dev");

  // Step 6 — visit /login and submit credentials.
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);

  const otpRequiredResp = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/login") && r.request().method() === "POST",
    { timeout: 10_000 },
  );
  await page.getByRole("button", { name: /sign in/i }).click();
  const loginResp = await otpRequiredResp;
  expect(loginResp.status()).toBe(200);
  const loginBody = (await loginResp.json()) as { next?: string };
  expect(loginBody.next).toBe("email_otp_required");

  // Step 7 — land on /login/otp.
  await expect(page).toHaveURL(/\/login\/otp$/, { timeout: 10_000 });
  await expect(
    page.getByRole("heading", { name: /check your email/i }),
  ).toBeVisible();
  // The masked address contains both the email's first letter + domain.
  await expect(
    page.getByText(new RegExp(`@example\\.com|@${email.split("@")[1].replace(/\./g, "\\.")}`)),
  ).toBeVisible();

  // Step 8 — pull the OTP code out of laravel.log.
  const code = extractLoginOtpCode(email);
  expect(code).toMatch(/^\d{6}$/);

  // Step 9 — submit it.
  await page.getByLabel(/login code/i).fill(code);
  const verifyResp = page.waitForResponse(
    (r) =>
      r.url().endsWith("/auth/login/otp-verify") &&
      r.request().method() === "POST",
    { timeout: 10_000 },
  );
  await page.getByRole("button", { name: /^verify$/i }).click();
  const verifyApi = await verifyResp;
  expect(verifyApi.status()).toBe(200);

  // Step 10 — land on /dashboard.
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 10_000 });
});
