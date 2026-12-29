<?php

namespace App\Services\RateLimit;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Progressive rate-limiting helper.
 *
 * Tracks per-key violation counts and temporary bans. The violation counter
 * decays after 15 minutes of inactivity; a ban lasts 30 minutes from the
 * moment it triggers. Both are read- and write-only via Cache so tests can
 * reset state with `Cache::flush()`.
 *
 * See documentation/infrastructure/security_architecture.md → Rate limiting.
 */
class RateLimitTier
{
    public const VIOLATION_TTL_SECONDS = 900;   // 15 minutes
    public const BAN_TTL_SECONDS       = 1800;  // 30 minutes

    public const TIER_NORMAL    = 0;
    public const TIER_REDUCED_1 = 1;
    public const TIER_REDUCED_2 = 2;
    public const TIER_REDUCED_3 = 3;
    public const TIER_BANNED    = -1;

    // Per-minute limits indexed by tier (0..3). Banned handled separately.
    public const LIMITS = [
        'api_read'     => [120, 60, 30, 15],
        'api_write'    => [40, 20, 10, 5],
        'autocomplete' => [300, 300, 300, 300],
        'auth'         => [5, 5, 5, 5],
    ];

    public static function tierLabel(int $tier): string
    {
        return match ($tier) {
            self::TIER_BANNED    => 'banned',
            self::TIER_REDUCED_3 => 'reduced_3',
            self::TIER_REDUCED_2 => 'reduced_2',
            self::TIER_REDUCED_1 => 'reduced_1',
            default              => 'normal',
        };
    }

    public static function keyFor(Request $request): string
    {
        $uid = $request->user()?->id;
        return $uid ? "u:{$uid}" : "ip:{$request->ip()}";
    }

    public static function currentTier(string $key): int
    {
        if (Cache::has("rate_banned:{$key}")) {
            return self::TIER_BANNED;
        }

        $violations = (int) Cache::get("rate_violations:{$key}", 0);

        return match (true) {
            $violations >= 10 => self::TIER_BANNED,
            $violations >= 6  => self::TIER_REDUCED_3,
            $violations >= 3  => self::TIER_REDUCED_2,
            $violations >= 1  => self::TIER_REDUCED_1,
            default           => self::TIER_NORMAL,
        };
    }

    public static function limitFor(string $limiter, int $tier): int
    {
        $limits = self::LIMITS[$limiter] ?? self::LIMITS['api_read'];

        if ($tier === self::TIER_BANNED) {
            return 0;
        }

        return $limits[$tier] ?? $limits[0];
    }

    /**
     * Increment the violation counter and, when it crosses 10, arm the ban.
     * Returns the new violation count.
     */
    public static function recordViolation(string $key): int
    {
        $current = (int) Cache::get("rate_violations:{$key}", 0);
        $next = $current + 1;
        Cache::put("rate_violations:{$key}", $next, self::VIOLATION_TTL_SECONDS);

        if ($next >= 10) {
            Cache::put(
                "rate_banned:{$key}",
                time() + self::BAN_TTL_SECONDS,
                self::BAN_TTL_SECONDS,
            );
        }

        return $next;
    }

    /**
     * Seconds remaining on an active ban (floor 1). When no ban is recorded,
     * returns 0 — callers should use this only after confirming a ban exists.
     */
    public static function banRetryAfter(string $key): int
    {
        $expiresAt = (int) Cache::get("rate_banned:{$key}", 0);

        if ($expiresAt === 0) {
            return 0;
        }

        return max(1, $expiresAt - time());
    }

    public static function violationCount(string $key): int
    {
        return (int) Cache::get("rate_violations:{$key}", 0);
    }
}
