import { z } from "zod";

// ── User (authenticated self) ───────────────────────────────────────────
//
// Returned by `GET /auth/user`, `POST /auth/register`, and
// `POST /auth/login`. `email_verified_at` is nullable — unverified users
// can still see their own record but are otherwise locked out by the
// `verified` middleware.
export const UserSchema = z.object({
  id: z.number(),
  username: z.string(),
  email: z.string(),
  email_verified_at: z.string().nullable(),
  bio: z.string().nullable(),
  created_at: z.string(),
  // Two-Factor Auth Phase B (2026-04-25). True when the user has opted
  // in to email-OTP login — `POST /auth/login` then returns
  // `{ next: 'email_otp_required', email }` instead of establishing a
  // session, and the frontend redirects to `/login/otp` for the code
  // entry. Settings reads the bit to set the toggle's initial state.
  email_otp_enabled: z.boolean(),
  // Two-Factor Auth Phase C (2026-04-25). True only when the user has
  // finished TOTP setup (raw `two_factor_confirmed_at` is non-NULL).
  // Used by the settings 2FA panel to decide between the "Set up
  // authenticator" CTA and the "Disable / Regenerate" controls.
  two_factor_confirmed: z.boolean(),
});
export type User = z.infer<typeof UserSchema>;

// ── Public user profile ─────────────────────────────────────────────────
//
// Returned by `GET /users/{username}`. `is_following` is gated on
// `$request->user()` so it's absent for unauthenticated viewers.
export const UserProfileSchema = z.object({
  id: z.number(),
  username: z.string(),
  bio: z.string().nullable(),
  created_at: z.string(),
  exercise_count: z.number(),
  exercise_bundle_count: z.number(),
  workout_count: z.number(),
  program_count: z.number(),
  follower_count: z.number(),
  following_count: z.number(),
  is_following: z.boolean().optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

// ── Response envelopes ──────────────────────────────────────────────────

export const AuthUserResponseSchema = z.object({ data: UserSchema });
export const UserProfileResponseSchema = z.object({ data: UserProfileSchema });

// ── Follow relationship user row ────────────────────────────────────────
//
// `GET /users/:username/followers` and `GET /users/:username/following`
// return `FollowResource` collections: `{id, username, created_at}`.
// NOT the same shape as `User` (no email, no bio, no
// email_verified_at) — this is the third-party view of a follow row.
// Drift caught in Phase 8.3 — the frontend was typing these responses
// as `PaginatedResponse<User>` and silently getting undefined on any
// email/bio access.
export const FollowUserSchema = z.object({
  id: z.number(),
  username: z.string(),
  created_at: z.string(),
  // Phase 65 / MT-172. True when the auth viewer follows this row's user.
  // Backend (`FollowResource`) projects it from an EXISTS subquery keyed on
  // the auth viewer's id; for guests the column is absent and the resource
  // defaults to `false`. The list pages read this to drive the per-row
  // Follow / Unfollow toggle that pre-Phase-65 was hardcoded to `false`.
  is_following: z.boolean(),
});
export type FollowUser = z.infer<typeof FollowUserSchema>;
