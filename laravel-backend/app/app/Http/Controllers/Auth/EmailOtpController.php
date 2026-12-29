<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Resources\UserResource;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Email-OTP self-management — enable + disable.
 *
 *   - `POST /api/user/me/email-otp/enable` — auth-gated, verified-gated.
 *     Sets `users.email_otp_enabled = true`. Requires a verified email
 *     (the OTP is only useful if we can deliver it). Returns the
 *     updated UserResource so the frontend can roll the new flag into
 *     its auth state without a follow-up GET /auth/user.
 *
 *   - `POST /api/user/me/email-otp/disable` — auth-gated, verified-gated.
 *     Sets `users.email_otp_enabled = false` AND deletes any
 *     outstanding row in `email_otp_tokens` so a code that was issued
 *     just before the toggle flipped can't still be redeemed.
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
class EmailOtpController extends Controller
{
    public function enable(Request $request): UserResource
    {
        $user = $request->user();

        if ($user->email_verified_at === null) {
            // Belt-and-braces: the route is already behind the
            // `verified` middleware so this branch should be
            // unreachable, but keeping the explicit check guards
            // against route-group regressions.
            throw ValidationException::withMessages([
                'email' => ['You must verify your email before enabling email codes.'],
            ]);
        }

        $user->email_otp_enabled = true;
        $user->save();

        return new UserResource($user->fresh());
    }

    public function disable(Request $request): UserResource
    {
        $user = $request->user();

        $user->email_otp_enabled = false;
        $user->save();

        // Burn any outstanding code so it can't be redeemed after the
        // user has decided the channel is no longer trusted.
        DB::table('email_otp_tokens')->where('email', $user->email)->delete();

        return new UserResource($user->fresh());
    }
}
