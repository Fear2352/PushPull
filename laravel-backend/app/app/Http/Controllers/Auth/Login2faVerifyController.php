<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\Login2faVerifyRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\Auth\RecoveryCodeService;
use App\Services\Auth\TotpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

/**
 * `POST /auth/login/2fa-verify`.
 *
 * Final step of the TOTP login flow. The user has already passed the
 * password gate via `POST /auth/login`, which detected
 * `two_factor_confirmed_at != NULL` and returned
 * `{ next: 'totp_required', email: <masked> }` without establishing a
 * session.
 *
 * The single `code` field carries either form — TOTP first, recovery
 * code as a fallback. We do NOT take a `recovery_code` flag from the
 * client because it would leak which form succeeded; the server tries
 * TOTP, and on miss tries the recovery-code path. Recovery codes are
 * single-use; consumption marks `used_at` on the matching row.
 *
 * Anti-enumeration: every failure path (unknown email, 2FA not
 * confirmed, wrong TOTP, expired/used recovery code) collapses to
 * `{ code: 'Invalid or expired code.' }`.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class Login2faVerifyController extends Controller
{
    public function __construct(
        private readonly TotpService $totpService,
        private readonly RecoveryCodeService $recoveryCodeService,
    ) {
    }

    public function __invoke(Login2faVerifyRequest $request): JsonResponse
    {
        $email = (string) $request->validated('email');
        $code = (string) $request->validated('code');

        $user = User::where('email', $email)->first();

        if ($user === null
            || $user->two_factor_confirmed_at === null
            || $user->two_factor_secret === null
        ) {
            throw ValidationException::withMessages([
                'code' => ['Invalid or expired code.'],
            ]);
        }

        $totpOk = $this->totpService->verify($user->two_factor_secret, $code);
        $recoveryOk = ! $totpOk && $this->recoveryCodeService->consume($user, $code);

        if (! $totpOk && ! $recoveryOk) {
            throw ValidationException::withMessages([
                'code' => ['Invalid or expired code.'],
            ]);
        }

        Auth::login($user);
        $request->session()->regenerate();

        return (new UserResource($user))->response();
    }
}
