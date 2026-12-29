<?php

namespace App\Http\Middleware;

use App\Services\RateLimit\RateLimitTier;
use Closure;
use Illuminate\Cache\RateLimiter;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

/**
 * Progressive rate-limiting middleware.
 *
 * Resolves a named limiter ("api_read" / "api_write" / "autocomplete" /
 * "auth" / "auto") and its per-tier limit from {@see RateLimitTier}, then
 * enforces the limit via Laravel's cache-backed RateLimiter. Each 429 bumps
 * the per-key violation counter; crossing 10 violations in 15 minutes arms
 * a 30-minute ban. Every successful and rejected response carries the
 * X-RateLimit-* headers the frontend reads to pick its UI tier.
 */
class ProgressiveThrottle
{
    public function __construct(protected RateLimiter $limiter) {}

    public function handle(Request $request, Closure $next, string $limiter = 'auto'): Response
    {
        $resolved = $this->resolveLimiter($request, $limiter);
        $key = RateLimitTier::keyFor($request);
        $cacheKey = "rl:{$resolved}:{$key}";

        // Active ban short-circuits everything. Returning the remaining ban
        // window lets the frontend render an accurate countdown.
        if (RateLimitTier::currentTier($key) === RateLimitTier::TIER_BANNED) {
            $retryAfter = RateLimitTier::banRetryAfter($key) ?: RateLimitTier::BAN_TTL_SECONDS;
            return $this->buildLimitedResponse($resolved, 0, 0, 'banned', $retryAfter);
        }

        $tier = RateLimitTier::currentTier($key);
        $limit = RateLimitTier::limitFor($resolved, $tier);

        if ($this->limiter->tooManyAttempts($cacheKey, $limit)) {
            $tierBefore = $tier;
            $violations = RateLimitTier::recordViolation($key);
            $tierAfter = RateLimitTier::currentTier($key);

            $this->logViolation($request, $key, $tierBefore, $tierAfter, $violations, $resolved);

            $retryAfter = $tierAfter === RateLimitTier::TIER_BANNED
                ? RateLimitTier::banRetryAfter($key)
                : $this->limiter->availableIn($cacheKey);

            return $this->buildLimitedResponse(
                $resolved,
                $limit,
                0,
                RateLimitTier::tierLabel($tierAfter),
                max(1, $retryAfter),
            );
        }

        $this->limiter->hit($cacheKey, 60);
        $remaining = max(0, $limit - $this->limiter->attempts($cacheKey));

        /** @var Response $response */
        $response = $next($request);

        // When a more-specific (inner) ProgressiveThrottle stacked on the
        // same route already attached its tier headers — e.g. route-level
        // `progressive:auth` sitting inside the api group's
        // `progressive:auto` for `/auth/login` — leave them alone. The
        // route-level middleware's limit is always the tighter of the two,
        // and the FE parses whichever Tier header reaches it. Overwriting
        // here would collapse the auth-specific limit back into api_write's
        // generic headers.
        if (! $response->headers->has('X-RateLimit-Tier')) {
            $response->headers->set('X-RateLimit-Limit', (string) $limit);
            $response->headers->set('X-RateLimit-Remaining', (string) $remaining);
            $response->headers->set('X-RateLimit-Tier', RateLimitTier::tierLabel($tier));
            $response->headers->set('X-RateLimit-Reset', (string) RateLimitTier::VIOLATION_TTL_SECONDS);
        }

        return $response;
    }

    /**
     * Explicit limiter names (`progressive:auth`, etc.) pass through to
     * RateLimitTier::LIMITS; `progressive:auto` resolves to `api_read` for
     * read-shaped methods and `api_write` for everything else. Known
     * limiter names right now: `api_read`, `api_write`, `auth`,
     * `autocomplete` — the pass-through is deliberate so new entries in
     * RateLimitTier::LIMITS need no middleware change.
     */
    private function resolveLimiter(Request $request, string $limiter): string
    {
        if ($limiter !== 'auto') {
            return $limiter;
        }

        // Read-shaped methods share the generous api_read pool; everything
        // else (write + RPC-style POSTs) falls into api_write.
        return in_array($request->getMethod(), ['GET', 'HEAD', 'OPTIONS'], true)
            ? 'api_read'
            : 'api_write';
    }

    private function buildLimitedResponse(
        string $limiter,
        int $limit,
        int $remaining,
        string $tierLabel,
        int $retryAfter,
    ): JsonResponse {
        $message = $tierLabel === 'banned'
            ? 'Too many requests. Please try again later.'
            : 'Request rate limit reached. Please slow down.';

        return response()->json(['message' => $message], 429, [
            'X-RateLimit-Limit'     => (string) $limit,
            'X-RateLimit-Remaining' => (string) $remaining,
            'X-RateLimit-Tier'      => $tierLabel,
            'X-RateLimit-Reset'     => (string) RateLimitTier::VIOLATION_TTL_SECONDS,
            'Retry-After'           => (string) max(1, $retryAfter),
        ]);
    }

    private function logViolation(
        Request $request,
        string $key,
        int $tierBefore,
        int $tierAfter,
        int $violations,
        string $limiter,
    ): void {
        Log::channel('rate_limit')->info('rate_limit_violation', [
            'ip'          => $request->ip(),
            'user_id'     => $request->user()?->id,
            'route'       => $request->path(),
            'method'      => $request->getMethod(),
            'limiter'     => $limiter,
            'tier_before' => RateLimitTier::tierLabel($tierBefore),
            'tier_after'  => RateLimitTier::tierLabel($tierAfter),
            'violations'  => $violations,
            'key'         => $key,
        ]);
    }
}
