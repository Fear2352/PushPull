<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\Auth\EmailOtpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;

/**
 * `POST /auth/login/otp-resend`.
 *
 * Re-issues an email OTP for a user mid-login. Public endpoint — the
 * user typed the password seconds ago and is sitting on `/login/otp`
 * waiting for the code, so we accept just the email and re-trigger the
 * notification.
 *
 * Anti-enumeration: ALWAYS returns 204 regardless of whether the email
 * belongs to a real user, regardless of whether `email_otp_enabled` is
 * true. Internally we only issue a fresh code if (a) the user exists,
 * (b) the user has `email_otp_enabled = true`, and (c) the user's
 * email is verified. Otherwise no-op. The frontend cannot distinguish
 * the branches — every request looks identical to a network observer.
 *
 * Tightened rate limit: this endpoint sits behind `throttle:1,1` (1
 * call per minute per IP) on TOP of the `progressive:auth` zone. The
 * inner throttle is what enforces the "max 1 per minute" UX promise on
 * the resend button.
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
class LoginOtpResendController extends Controller
{
    public function __construct(
        private readonly EmailOtpService $emailOtpService,
    ) {
    }

    public function __invoke(Request $request): JsonResponse
    {
        // We can't use a FormRequest here because we want a 204 even on
        // validation failure (anti-enumeration — telling the caller
        // "email is not a valid email" leaks shape too).
        $validator = Validator::make($request->all(), [
            'email' => ['required', 'string', 'email'],
        ]);
        if ($validator->fails()) {
            return response()->json(null, 204);
        }

        $email = (string) $validator->validated()['email'];
        $user = User::where('email', $email)->first();

        if (
            $user !== null
            && $user->email_otp_enabled
            && $user->email_verified_at !== null
        ) {
            $this->emailOtpService->issue($user);
        }

        return response()->json(null, 204);
    }
}
