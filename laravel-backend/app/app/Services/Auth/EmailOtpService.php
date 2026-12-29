<?php

namespace App\Services\Auth;

use App\Models\User;
use App\Notifications\LoginOtpNotification;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Email-OTP issuance + verification.
 *
 * Mirrors the `password_reset_tokens` model: one row per email, hashed
 * code in DB, raw code in transit only. The single-row primary key on
 * `email` means re-issuing while a row already exists overwrites it —
 * the user can't accumulate multiple outstanding codes, so a stale
 * code from an earlier attempt cannot be replayed once a fresh one is
 * issued.
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
class EmailOtpService
{
    public const EXPIRY_MINUTES = 10;
    private const CODE_LENGTH = 6;

    /**
     * Issue a fresh 6-digit code for `$user`. Stores `Hash::make($code)`
     * in `email_otp_tokens` (overwriting any prior row for this email)
     * and emails the raw code via `LoginOtpNotification`.
     */
    public function issue(User $user): void
    {
        $code = $this->generateCode();

        DB::table('email_otp_tokens')->updateOrInsert(
            ['email' => $user->email],
            [
                'email' => $user->email,
                'code' => Hash::make($code),
                'created_at' => Carbon::now(),
            ],
        );

        $user->notify(new LoginOtpNotification($code));
    }

    /**
     * Verify `$code` against the stored hash for `$user->email`.
     *
     * Returns `false` on any failure path (no row, expired, mismatch).
     * On success the row is deleted (single-use). On expiry the row is
     * also deleted so an attacker can't keep probing it after the
     * window closes.
     */
    public function verify(User $user, string $code): bool
    {
        $row = DB::table('email_otp_tokens')->where('email', $user->email)->first();

        if ($row === null) {
            return false;
        }

        if (CarbonImmutable::parse($row->created_at)->addMinutes(self::EXPIRY_MINUTES)->isPast()) {
            DB::table('email_otp_tokens')->where('email', $user->email)->delete();

            return false;
        }

        if (! Hash::check($code, $row->code)) {
            return false;
        }

        DB::table('email_otp_tokens')->where('email', $user->email)->delete();

        return true;
    }

    /**
     * Mask the email for the `next: 'email_otp_required'` response so
     * the frontend can show "we sent a code to a••@example.com" without
     * us echoing the full address back across the wire to a half-
     * authenticated session.
     */
    public function maskEmail(string $email): string
    {
        $parts = explode('@', $email, 2);
        if (count($parts) !== 2) {
            return $email;
        }
        [$local, $domain] = $parts;
        $first = $local[0] ?? '';
        $last = strlen($local) > 1 ? $local[strlen($local) - 1] : '';
        $hiddenLength = max(1, strlen($local) - 2);

        return $first.str_repeat('•', $hiddenLength).$last.'@'.$domain;
    }

    private function generateCode(): string
    {
        return str_pad((string) random_int(0, 999999), self::CODE_LENGTH, '0', STR_PAD_LEFT);
    }
}
