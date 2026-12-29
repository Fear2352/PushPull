<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\LoginRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\Auth\EmailOtpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

/**
 * `POST /auth/login`.
 *
 * Two-Factor Auth Phase B (2026-04-25): if the user has
 * `email_otp_enabled = true`, the password-validated request does NOT
 * yet establish a session. Instead an OTP is issued via
 * `EmailOtpService::issue()` and the response body carries
 * `{ next: 'email_otp_required', email: <masked> }` so the frontend can
 * navigate the user to `/login/otp` for code entry. The session is
 * established by `LoginOtpVerifyController` once the user submits a
 * valid code.
 *
 * Two-Factor Auth Phase C (2026-04-25): if the user has TOTP enabled
 * (`two_factor_confirmed_at != NULL`) the response body carries
 * `{ next: 'totp_required', email: <masked> }`. TOTP takes priority
 * over email OTP — when a user has both enabled, the stronger factor
 * gates the session. The session is established by
 * `Login2faVerifyController` once the user submits a valid TOTP or
 * recovery code.
 *
 * Bad-credentials, unknown-email, and bad-OTP all collapse to the same
 * 422 surface so the failure case can't enumerate which step was wrong.
 */
class LoginController extends Controller
{
    public function __construct(
        private readonly EmailOtpService $emailOtpService,
    ) {
    }

    public function __invoke(LoginRequest $request): JsonResponse
    {
        $credentials = $request->validated();

        // `Auth::validate` runs the user-provider's credential check
        // (Hash::check + dummy-user timing protection) WITHOUT logging
        // the user in. This is the right primitive for the 2FA gate:
        // if the user has email-OTP enabled we want to verify the
        // password but defer session establishment until the OTP is
        // also validated.
        if (! Auth::validate($credentials)) {
            throw ValidationException::withMessages([
                'email' => ['The provided credentials are incorrect.'],
            ]);
        }

        $email = (string) ($credentials['email'] ?? '');
        $user = User::where('email', $email)->first();

        // `Auth::validate` returned true above, so the user must exist;
        // this check is just a type-narrower for static analysis.
        if ($user === null) {
            throw ValidationException::withMessages([
                'email' => ['The provided credentials are incorrect.'],
            ]);
        }

        // TOTP takes priority over email OTP — if a user has both
        // enabled, the stronger factor gates the session. We do NOT
        // emit an email OTP in the TOTP branch because doing so would
        // leak the user's secondary email-OTP enrolment to anyone who
        // briefly knows the password (a small but real anti-
        // enumeration concern).
        if ($user->two_factor_confirmed_at !== null) {
            return response()->json([
                'next' => 'totp_required',
                'email' => $this->emailOtpService->maskEmail($user->email),
            ]);
        }

        if ($user->email_otp_enabled) {
            // Password is valid — but 2FA gate is up. Don't establish a
            // session yet; issue a code and tell the frontend to bounce
            // the user to /login/otp.
            $this->emailOtpService->issue($user);

            return response()->json([
                'next' => 'email_otp_required',
                'email' => $this->emailOtpService->maskEmail($user->email),
            ]);
        }

        Auth::login($user);
        $request->session()->regenerate();

        return (new UserResource(Auth::user()))->response();
    }
}
