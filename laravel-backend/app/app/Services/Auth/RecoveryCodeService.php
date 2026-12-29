<?php

namespace App\Services\Auth;

use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * 8 single-use recovery codes per user, generated when TOTP setup is
 * confirmed. Codes are 10-character alphanumeric strings (`Str::random`
 * draws from `[A-Za-z0-9]` so the keyspace is 62^10 ≈ 8.4 × 10^17).
 *
 * Storage:
 * - DB column holds `Hash::make($raw)` (bcrypt). Plaintext is shown to
 *   the user ONCE at setup-confirm and once per regenerate.
 * - Single-use is enforced via the `used_at` timestamp; consumed rows
 *   are kept in the table so we have an audit trail. A reused code
 *   returns `false` from `consume()` because the `whereNull('used_at')`
 *   scope filters it out.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class RecoveryCodeService
{
    public const CODE_COUNT = 8;
    public const CODE_LENGTH = 10;

    /**
     * Wipe any existing recovery codes for `$user` and generate a fresh
     * batch of 8. Returns the raw codes for one-time display to the
     * caller — the caller is responsible for handing them to the user
     * exactly once and never persisting them.
     *
     * Wrapped in a transaction so a generation failure mid-loop can't
     * leave the user with a partial set.
     *
     * @return array<int, string>
     */
    public function generateForUser(User $user): array
    {
        return DB::transaction(function () use ($user): array {
            DB::table('two_factor_recovery_codes')
                ->where('user_id', $user->id)
                ->delete();

            $codes = [];
            $rows = [];
            $now = Carbon::now();

            for ($i = 0; $i < self::CODE_COUNT; $i++) {
                $raw = Str::random(self::CODE_LENGTH);
                $codes[] = $raw;
                $rows[] = [
                    'user_id' => $user->id,
                    'code' => Hash::make($raw),
                    'used_at' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }

            DB::table('two_factor_recovery_codes')->insert($rows);

            return $codes;
        });
    }

    /**
     * Verify `$rawCode` against the user's unused recovery-code rows.
     * On a hit, mark the row consumed and return true. On miss, return
     * false. The plain-string `Hash::check` is constant-time (bcrypt is
     * password-equality timing-safe).
     */
    public function consume(User $user, string $rawCode): bool
    {
        $rows = DB::table('two_factor_recovery_codes')
            ->where('user_id', $user->id)
            ->whereNull('used_at')
            ->get();

        foreach ($rows as $row) {
            if (Hash::check($rawCode, $row->code)) {
                DB::table('two_factor_recovery_codes')
                    ->where('id', $row->id)
                    ->update([
                        'used_at' => Carbon::now(),
                        'updated_at' => Carbon::now(),
                    ]);

                return true;
            }
        }

        return false;
    }

    /**
     * Wipe every recovery-code row for `$user`. Called from
     * `TwoFactorController::disable` so the rows go away the moment
     * 2FA is turned off — there is no "still valid after disable"
     * surface for an attacker to abuse.
     */
    public function deleteAllForUser(User $user): void
    {
        DB::table('two_factor_recovery_codes')
            ->where('user_id', $user->id)
            ->delete();
    }
}
