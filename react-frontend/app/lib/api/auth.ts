import apiClient, { parseResponse } from "./apiConfig";
import { AuthUserResponseSchema } from "@/lib/types/userSchema";
import type { User } from "@/lib/types";

function getCsrfUrl(): string {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api";
  try {
    const url = new URL(apiUrl);
    return `${url.origin}/sanctum/csrf-cookie`;
  } catch {
    return "http://localhost:8000/sanctum/csrf-cookie";
  }
}

export const getCsrfCookie = () =>
  apiClient.get(getCsrfUrl(), { baseURL: "" });

// Note: `POST /auth/register` is NOT protected by the backend idempotency
// middleware because that middleware scopes keys per authenticated user and
// the register route is public. A duplicate register attempt for the same
// email will fail the UNIQUE constraint and return 422, which the caller
// should surface as an inline field error.
export const register = async (data: {
  username: string;
  email: string;
  password: string;
  password_confirmation: string;
  terms_accepted: boolean;
}) => {
  const res = await apiClient.post<{ data: User }>("/auth/register", data);
  parseResponse(AuthUserResponseSchema, res.data, "POST /auth/register");
  return res;
};

// `POST /auth/login` returns one of three shapes:
//   - `{ data: User }` — credentials valid AND no 2FA gate; session is
//     established server-side.
//   - `{ next: 'email_otp_required', email: '<masked>' }` — credentials
//     valid, user has email-OTP enabled (Two-Factor Auth Phase B). No
//     session yet; the frontend must navigate to `/login/otp` and
//     submit the code via `verifyLoginOtp`.
//   - `{ next: 'totp_required', email: '<masked>' }` — credentials
//     valid, user has TOTP confirmed (Two-Factor Auth Phase C). No
//     session yet; the frontend must navigate to `/login/2fa` and
//     submit a TOTP or recovery code via `verifyLogin2fa`.
//
// TOTP outranks email-OTP — when a user has both enabled, the backend
// always returns `totp_required`.
export type LoginSuccess = { data: User };
export type LoginOtpRequired = { next: "email_otp_required"; email: string };
export type LoginTotpRequired = { next: "totp_required"; email: string };
export type LoginResponse =
  | LoginSuccess
  | LoginOtpRequired
  | LoginTotpRequired;

export const isLoginOtpRequired = (
  payload: unknown,
): payload is LoginOtpRequired =>
  typeof payload === "object" &&
  payload !== null &&
  (payload as LoginOtpRequired).next === "email_otp_required";

export const isLoginTotpRequired = (
  payload: unknown,
): payload is LoginTotpRequired =>
  typeof payload === "object" &&
  payload !== null &&
  (payload as LoginTotpRequired).next === "totp_required";

export const login = async (data: { email: string; password: string }) => {
  const res = await apiClient.post<LoginResponse>("/auth/login", data);
  if (!isLoginOtpRequired(res.data) && !isLoginTotpRequired(res.data)) {
    parseResponse(AuthUserResponseSchema, res.data, "POST /auth/login");
  }
  return res;
};

export const verifyLoginOtp = async (data: {
  email: string;
  code: string;
}) => {
  const res = await apiClient.post<{ data: User }>(
    "/auth/login/otp-verify",
    data,
  );
  parseResponse(AuthUserResponseSchema, res.data, "POST /auth/login/otp-verify");
  return res;
};

// Resend the login OTP. Always 204 from the backend (anti-enumeration);
// the throttle middleware can also return 429 once per minute is
// exceeded — caller should surface that to the user.
export const resendLoginOtp = (data: { email: string }) =>
  apiClient.post("/auth/login/otp-resend", data);

export const enableEmailOtp = async () => {
  const res = await apiClient.post<{ data: User }>(
    "/user/me/email-otp/enable",
  );
  parseResponse(
    AuthUserResponseSchema,
    res.data,
    "POST /user/me/email-otp/enable",
  );
  return res;
};

export const disableEmailOtp = async () => {
  const res = await apiClient.post<{ data: User }>(
    "/user/me/email-otp/disable",
  );
  parseResponse(
    AuthUserResponseSchema,
    res.data,
    "POST /user/me/email-otp/disable",
  );
  return res;
};

// ── TOTP 2FA (Two-Factor Auth Phase C, 2026-04-25) ─────────────────────
//
// Setup is two-step: `setup-start` returns a fresh secret + the
// `otpauth://...` URL the frontend renders as a QR code. The user
// scans, enters the 6-digit code, and `setup-confirm` flips
// `two_factor_confirmed_at` and returns 8 recovery codes (shown ONCE).
// Login verification accepts a TOTP OR a recovery code on a single
// `code` field. Disable + regenerate-recovery-codes both require
// password re-confirmation.

export type Setup2faStartResponse = {
  secret: string;
  qr_code_url: string;
};

export const setup2faStart = () =>
  apiClient.post<Setup2faStartResponse>("/user/me/2fa/setup-start");

export type Setup2faConfirmResponse = {
  recovery_codes: string[];
};

export const setup2faConfirm = (data: { code: string }) =>
  apiClient.post<Setup2faConfirmResponse>("/user/me/2fa/setup-confirm", data);

export const disable2fa = async (data: { password: string }) => {
  const res = await apiClient.post<{ data: User }>(
    "/user/me/2fa/disable",
    data,
  );
  parseResponse(AuthUserResponseSchema, res.data, "POST /user/me/2fa/disable");
  return res;
};

export const regenerate2faRecoveryCodes = (data: { password: string }) =>
  apiClient.post<Setup2faConfirmResponse>(
    "/user/me/2fa/regenerate-recovery-codes",
    data,
  );

export const verifyLogin2fa = async (data: { email: string; code: string }) => {
  const res = await apiClient.post<{ data: User }>(
    "/auth/login/2fa-verify",
    data,
  );
  parseResponse(AuthUserResponseSchema, res.data, "POST /auth/login/2fa-verify");
  return res;
};

export const logout = () => apiClient.post("/auth/logout");

export const getAuthUser = async () => {
  const res = await apiClient.get<{ data: User }>("/auth/user");
  parseResponse(AuthUserResponseSchema, res.data, "GET /auth/user");
  return res;
};

export const resendVerificationEmail = () =>
  apiClient.post("/auth/email/resend");

export const changePassword = (data: {
  current_password: string;
  password: string;
  password_confirmation: string;
}) => apiClient.put("/auth/password", data);

export const updateAuthProfile = async (data: { bio?: string | null }) => {
  const res = await apiClient.put<{ data: User }>("/auth/user", data);
  parseResponse(AuthUserResponseSchema, res.data, "PUT /auth/user");
  return res;
};

export const logoutOtherDevices = (data: { password: string }) =>
  apiClient.post("/auth/logout-others", data);

// Self-service account deletion — two-step (`delete_account.md` Phase A).
//
//   1. `requestAccountDeletion` posts to `/user/me/delete-request`. The user
//      must supply their current password + the literal string
//      `delete <username>` (lowercase, exact). Backend issues a 30-min
//      single-use email token; success returns 204.
//   2. `confirmAccountDeletion` posts to `/user/me/delete-confirm` with the
//      `{ token, email }` pair from the email URL. Backend runs the cascade
//      transaction and returns 204; the cookie is now stale (server-side
//      session invalidated). The frontend follows up with a queryClient cache
//      reset + AuthContext logout to converge local state.

export const requestAccountDeletion = (data: {
  password: string;
  confirmation: string;
}) => apiClient.post("/user/me/delete-request", data);

export const confirmAccountDeletion = (data: {
  token: string;
  email: string;
}) => apiClient.post("/user/me/delete-confirm", data);

/**
 * Profile-bundle export (`delete_account.md` Phase C). Returns the raw
 * `AxiosResponse` so the caller can extract the `Content-Disposition`
 * filename + the JSON blob. `responseType: "blob"` keeps the browser's
 * download-on-blob path simple (`URL.createObjectURL` + `<a download>`).
 */
export const fetchProfileExport = () =>
  apiClient.get("/user/me/export", { responseType: "blob" });
