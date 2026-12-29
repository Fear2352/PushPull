<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\ResetPasswordRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

/**
 * `POST /auth/reset-password`.
 *
 * Consumes a one-time token issued by `ForgotPasswordController`. Token
 * storage mirrors Laravel's stock password broker: `password_reset_tokens`
 * holds `{email, token (hashed), created_at}` keyed by email. We verify
 * the raw token from the request against the hashed DB value with
 * `Hash::check` in constant time, check the row has not expired
 * (60 min — the Laravel default), then:
 *
 *   1. rewrite `users.password` (the model's `hashed` cast re-hashes),
 *   2. delete the token row (single-use),
 *   3. `Auth::login` the user + regenerate the session so the response
 *      carries a fresh cookie and the frontend lands on /dashboard
 *      without a second round trip to `/auth/login`,
 *   4. delete every OTHER session row for the user — the freshly-issued
 *      session (this device) is preserved. Auth-hardening rollout
 *      (2026-04-25): a password reset is the canonical "I think my
 *      account is compromised" lever, so it must lock other sessions
 *      out, not just rotate the password they already used.
 *
 * Token-mismatch / expired / unknown-email all collapse to the same
 * 422 with field `email` so the failure surface cannot enumerate
 * accounts.
 */
class ResetPasswordController extends Controller
{
    // Match Laravel's default password-broker `expire` setting (minutes).
    private const TOKEN_EXPIRY_MINUTES = 60;

    public function __invoke(ResetPasswordRequest $request): JsonResponse
    {
        $email = (string) $request->validated('email');
        $token = (string) $request->validated('token');
        $password = (string) $request->validated('password');

        $row = DB::table('password_reset_tokens')->where('email', $email)->first();

        if ($row === null || ! Hash::check($token, $row->token)) {
            throw ValidationException::withMessages([
                'email' => ['This password reset link is invalid or has expired.'],
            ]);
        }

        if (Carbon::parse($row->created_at)->addMinutes(self::TOKEN_EXPIRY_MINUTES)->isPast()) {
            // Burn the expired row so a lurker cannot keep probing it.
            DB::table('password_reset_tokens')->where('email', $email)->delete();
            throw ValidationException::withMessages([
                'email' => ['This password reset link is invalid or has expired.'],
            ]);
        }

        $user = User::where('email', $email)->first();
        if ($user === null) {
            // Row existed + token matched but the user vanished between
            // issue + consume (account deleted). Collapse to the same
            // 422 surface as any other failure path.
            throw ValidationException::withMessages([
                'email' => ['This password reset link is invalid or has expired.'],
            ]);
        }

        $user->password = $password;
        $user->save();

        DB::table('password_reset_tokens')->where('email', $email)->delete();

        // Stateful login — the request goes through the Sanctum SPA
        // stack so session regeneration issues a fresh cookie the
        // frontend cookie jar picks up automatically.
        Auth::login($user);
        $request->session()->regenerate();

        // Kill every other session for this user. The newly-logged-in
        // session (current device) is preserved via the `id !=` clause.
        DB::table('sessions')
            ->where('user_id', $user->id)
            ->where('id', '!=', $request->session()->getId())
            ->delete();

        return (new UserResource($user))->response();
    }
}
