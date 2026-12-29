<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\LoginOtpVerifyRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\Auth\EmailOtpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

/**
 * `POST /auth/login/otp-verify`.
 *
 * Final step of the email-OTP login flow. The user has already passed
 * the password gate via `POST /auth/login`, which issued a 6-digit
 * code to their inbox and returned `{ next: 'email_otp_required' }`
 * without establishing a session. This endpoint takes the code +
 * email, verifies it via `EmailOtpService::verify()`, then logs the
 * user in.
 *
 * Anti-enumeration: every failure path (unknown email, missing
 * outstanding token, wrong code, expired code) collapses to the same
 * 422 with field `code` and message "Invalid or expired code." so the
 * frontend can't distinguish between them and an attacker can't probe
 * for which emails have outstanding tokens.
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
class LoginOtpVerifyController extends Controller
{
    public function __construct(
        private readonly EmailOtpService $emailOtpService,
    ) {
    }

    public function __invoke(LoginOtpVerifyRequest $request): JsonResponse
    {
        $email = (string) $request->validated('email');
        $code = (string) $request->validated('code');

        $user = User::where('email', $email)->first();

        if ($user === null || ! $this->emailOtpService->verify($user, $code)) {
            throw ValidationException::withMessages([
                'code' => ['Invalid or expired code.'],
            ]);
        }

        Auth::login($user);
        $request->session()->regenerate();

        return (new UserResource($user))->response();
    }
}
