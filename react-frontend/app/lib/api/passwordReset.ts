import apiClient, { parseResponse } from "./apiConfig";
import { AuthUserResponseSchema } from "@/lib/types/userSchema";
import type { User } from "@/lib/types";

/**
 * Request a password-reset email.
 *
 * The backend always returns 204 whether or not the email matches a
 * real user (anti-enumeration — see `ForgotPasswordController`). The
 * UI therefore renders the same success surface regardless of response
 * body.
 */
export const requestPasswordReset = (data: { email: string }) =>
  apiClient.post("/auth/forgot-password", data);

/**
 * Consume a reset token. On 200, the backend has issued a fresh
 * Sanctum session cookie so subsequent `/auth/user` calls authenticate
 * without a round-trip to `/auth/login`.
 *
 * Failure modes (unknown email, wrong token, expired) all return 422
 * with `errors.email[]` — the form surfaces that as an inline field
 * error.
 */
export const resetPassword = async (data: {
  email: string;
  token: string;
  password: string;
  password_confirmation: string;
}) => {
  const res = await apiClient.post<{ data: User }>(
    "/auth/reset-password",
    data
  );
  parseResponse(AuthUserResponseSchema, res.data, "POST /auth/reset-password");
  return res;
};
