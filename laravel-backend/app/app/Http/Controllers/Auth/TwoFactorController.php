<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\Disable2faRequest;
use App\Http\Requests\Auth\Setup2faConfirmRequest;
use App\Http\Resources\UserResource;
use App\Services\Auth\RecoveryCodeService;
use App\Services\Auth\TotpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/**
 * TOTP self-management — setup, confirm, disable, regenerate codes.
 *
 *   - `POST /api/user/me/2fa/setup-start` — auth+verified. Generates a
 *     fresh TOTP secret, persists it on the user (encrypted via the
 *     `'two_factor_secret' => 'encrypted'` cast) WITHOUT setting
 *     `two_factor_confirmed_at`. Returns the secret + the
 *     `otpauth://...` URL the frontend hands to its QR renderer. The
 *     user is NOT yet 2FA-protected after this call — the login gate
 *     keys off `two_factor_confirmed_at != NULL`.
 *
 *   - `POST /api/user/me/2fa/setup-confirm` — auth+verified. Validates
 *     a 6-digit code against the persisted secret. On success, sets
 *     `two_factor_confirmed_at = now()` and generates 8 fresh recovery
 *     codes (returned ONCE in the response). On failure, 422 — the
 *     secret stays in place so the user can retry without restarting.
 *
 *   - `POST /api/user/me/2fa/disable` — auth+verified. Password-gated.
 *     Wipes the secret, the confirmed-at timestamp, AND every recovery
 *     code row for the user. After this call the next login skips the
 *     2FA challenge.
 *
 *   - `POST /api/user/me/2fa/regenerate-recovery-codes` — auth+verified.
 *     Password-gated. Wipes the existing codes and generates 8 new ones.
 *     Returned ONCE. The TOTP secret is untouched.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class TwoFactorController extends Controller
{
    public function __construct(
        private readonly TotpService $totpService,
        private readonly RecoveryCodeService $recoveryCodeService,
    ) {
    }

    public function setupStart(Request $request): JsonResponse
    {
        $user = $request->user();

        // Block re-enrolling while 2FA is already confirmed. The user
        // must `disable` first — re-enrolling silently would let an
        // attacker who stole a logged-in session quietly swap the
        // secret out from under the legitimate user.
        if ($user->two_factor_confirmed_at !== null) {
            throw ValidationException::withMessages([
                'two_factor' => ['Two-factor authentication is already enabled.'],
            ]);
        }

        $secret = $this->totpService->generateSecret();
        $user->two_factor_secret = $secret;
        $user->save();

        return response()->json([
            'secret' => $secret,
            'qr_code_url' => $this->totpService->qrCodeUrl($user, $secret),
        ]);
    }

    public function setupConfirm(Setup2faConfirmRequest $request): JsonResponse
    {
        $user = $request->user();
        $code = (string) $request->validated('code');

        if ($user->two_factor_secret === null || $user->two_factor_confirmed_at !== null) {
            // No outstanding setup-start, or 2FA already confirmed —
            // either is a misuse of this endpoint. Same 422 surface
            // either way.
            throw ValidationException::withMessages([
                'code' => ['Invalid or expired code.'],
            ]);
        }

        if (! $this->totpService->verify($user->two_factor_secret, $code)) {
            throw ValidationException::withMessages([
                'code' => ['Invalid or expired code.'],
            ]);
        }

        $user->two_factor_confirmed_at = now();
        $user->save();

        $codes = $this->recoveryCodeService->generateForUser($user);

        return response()->json([
            'recovery_codes' => $codes,
        ]);
    }

    public function disable(Disable2faRequest $request): JsonResponse
    {
        $user = $request->user();

        $user->two_factor_secret = null;
        $user->two_factor_confirmed_at = null;
        $user->save();

        $this->recoveryCodeService->deleteAllForUser($user);

        return (new UserResource($user->fresh()))->response();
    }

    public function regenerateRecoveryCodes(Disable2faRequest $request): JsonResponse
    {
        $user = $request->user();

        if ($user->two_factor_confirmed_at === null) {
            // Regenerating codes when 2FA isn't enabled is a misuse —
            // there's nothing for the codes to recover.
            throw ValidationException::withMessages([
                'two_factor' => ['Two-factor authentication is not enabled.'],
            ]);
        }

        $codes = $this->recoveryCodeService->generateForUser($user);

        return response()->json([
            'recovery_codes' => $codes,
        ]);
    }
}
