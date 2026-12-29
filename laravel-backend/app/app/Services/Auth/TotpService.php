<?php

namespace App\Services\Auth;

use App\Models\User;
use PragmaRX\Google2FALaravel\Google2FA;

/**
 * Thin wrapper around `pragmarx/google2fa-laravel` for the three calls
 * `TwoFactorController` and `Login2faVerifyController` actually need:
 * generate a fresh base32 secret, build the `otpauth://` URL the
 * frontend hands to its QR renderer, and verify a 6-digit code against
 * a previously stored secret.
 *
 * The wrapper exists to keep the package's surface from leaking into
 * the controllers (matches the `EmailOtpService` style) and to give the
 * tests a clean DI seam — `app()->bind(TotpService::class, FakeService)`
 * in a test is simpler than re-wiring the underlying Google2FA facade.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class TotpService
{
    /**
     * The issuer label that ends up in the authenticator-app entry next
     * to the user's email. Kept hard-coded — the brand name doesn't
     * vary per environment.
     */
    public const ISSUER = 'Push-Pull';

    public function __construct(
        private readonly Google2FA $google2fa,
    ) {
    }

    /**
     * Generate a fresh 16-character base32 secret. The caller is
     * responsible for persisting the result on the user (encrypted
     * via the `'two_factor_secret' => 'encrypted'` cast).
     */
    public function generateSecret(): string
    {
        return $this->google2fa->generateSecretKey();
    }

    /**
     * Build the `otpauth://totp/...` URL the user's authenticator app
     * scans. The URL embeds the issuer label, the holder identity
     * (the user's email), and the base32 secret.
     */
    public function qrCodeUrl(User $user, string $secret): string
    {
        return $this->google2fa->getQRCodeUrl(
            self::ISSUER,
            $user->email,
            $secret,
        );
    }

    /**
     * Verify a 6-digit code against `$secret`. The underlying
     * `verifyKey` accepts a small clock drift window (default ±1 step
     * = ±30s) which is the standard guidance — too tight a window
     * causes false negatives when the user's phone clock drifts.
     */
    public function verify(string $secret, string $code): bool
    {
        return $this->google2fa->verifyKey($secret, $code);
    }
}
