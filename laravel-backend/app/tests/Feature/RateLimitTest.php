<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\RateLimit\RateLimitTier;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Feature 05 — Progressive rate limiting.
 *
 * Covers the ProgressiveThrottle middleware and the RateLimitTier helper:
 * normal tier headers, progressive halving, temporary ban, violation decay,
 * separate keys per authenticated user vs. anonymous IP, and that the
 * rate_limit log channel receives structured entries on every violation.
 *
 * Cache is flushed in setUp so each test sees a clean tier/ban state.
 *
 * RefreshDatabase is required because several tests call
 * `User::factory()->create()`; without the per-test transaction rollback
 * those rows commit and pollute the `pushpull_test` users table, which in
 * turn makes sibling suites (e.g. `SearchUsersTest`) flaky when Faker's
 * random usernames happen to match their search fixture substrings.
 */
class RateLimitTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    public function test_normal_tier_headers_on_successful_get(): void
    {
        // Auth-wall unification (2026-04-28): /muscles is now auth:sanctum-gated.
        // Authenticate so the response is 200; rate-limit headers ride alongside.
        $response = $this->actingAs(User::factory()->create())->getJson('/muscles');

        $response->assertOk();
        $response->assertHeader('X-RateLimit-Tier', 'normal');
        $response->assertHeader('X-RateLimit-Limit', '120');
        $response->assertHeader('X-RateLimit-Reset', (string) RateLimitTier::VIOLATION_TTL_SECONDS);
        $this->assertSame(119, (int) $response->headers->get('X-RateLimit-Remaining'));
    }

    public function test_authenticated_user_sees_api_write_limit_on_mutations(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->putJson('/auth/user', ['bio' => 'hello']);

        $response->assertOk();
        $response->assertHeader('X-RateLimit-Tier', 'normal');
        $response->assertHeader('X-RateLimit-Limit', '40');
    }

    public function test_progressive_halving_after_three_violations(): void
    {
        $user = User::factory()->create();
        $key = "u:{$user->id}";

        // Simulate three prior violations without hitting the API so tier
        // is `reduced_2` (halved twice).
        Cache::put("rate_violations:{$key}", 3, RateLimitTier::VIOLATION_TTL_SECONDS);

        $response = $this->actingAs($user)->getJson('/muscles');

        $response->assertOk();
        $response->assertHeader('X-RateLimit-Tier', 'reduced_2');
        $response->assertHeader('X-RateLimit-Limit', '30');
    }

    /**
     * @return array<string, array{0: int, 1: string, 2: int}>
     */
    public static function tierProvider(): array
    {
        return [
            '0 violations → normal'     => [0, 'normal',    120],
            '1 violation  → reduced_1'  => [1, 'reduced_1', 60],
            '2 violations → reduced_1'  => [2, 'reduced_1', 60],
            '3 violations → reduced_2'  => [3, 'reduced_2', 30],
            '5 violations → reduced_2'  => [5, 'reduced_2', 30],
            '6 violations → reduced_3'  => [6, 'reduced_3', 15],
            '9 violations → reduced_3'  => [9, 'reduced_3', 15],
        ];
    }

    #[DataProvider('tierProvider')]
    public function test_tier_boundaries_match_table(int $violations, string $label, int $limit): void
    {
        $user = User::factory()->create();
        $key = "u:{$user->id}";

        if ($violations > 0) {
            Cache::put("rate_violations:{$key}", $violations, RateLimitTier::VIOLATION_TTL_SECONDS);
        }

        $response = $this->actingAs($user)->getJson('/muscles');

        $response->assertOk();
        $response->assertHeader('X-RateLimit-Tier', $label);
        $response->assertHeader('X-RateLimit-Limit', (string) $limit);
    }

    public function test_ban_tier_returns_429_with_retry_after_and_no_downstream_handler(): void
    {
        $user = User::factory()->create();
        $key = "u:{$user->id}";

        // 10 violations → tier computes to banned on next request.
        Cache::put("rate_violations:{$key}", 10, RateLimitTier::VIOLATION_TTL_SECONDS);
        Cache::put(
            "rate_banned:{$key}",
            time() + RateLimitTier::BAN_TTL_SECONDS,
            RateLimitTier::BAN_TTL_SECONDS,
        );

        $response = $this->actingAs($user)->getJson('/muscles');

        $response->assertStatus(429);
        $response->assertHeader('X-RateLimit-Tier', 'banned');
        $response->assertJsonPath('message', 'Too many requests. Please try again later.');

        $retryAfter = (int) $response->headers->get('Retry-After');
        $this->assertGreaterThanOrEqual(1, $retryAfter);
        $this->assertLessThanOrEqual(RateLimitTier::BAN_TTL_SECONDS, $retryAfter);
    }

    public function test_violations_decay_when_cache_entry_expires(): void
    {
        $user = User::factory()->create();
        $key = "u:{$user->id}";

        // Pre-load violations, then wipe as if the 15-min TTL expired.
        Cache::put("rate_violations:{$key}", 5, RateLimitTier::VIOLATION_TTL_SECONDS);
        Cache::forget("rate_violations:{$key}");

        $response = $this->actingAs($user)->getJson('/muscles');

        $response->assertOk();
        $response->assertHeader('X-RateLimit-Tier', 'normal');
    }

    public function test_separate_keys_for_authenticated_user_and_anonymous_ip(): void
    {
        // Auth-wall unification (2026-04-28): /muscles now requires auth, so
        // anonymous responses are 401 with no tier header attached (auth gate
        // intercepts before the rate-limit middleware's post-handler runs).
        // Assert the keying-separation invariant through RateLimitTier
        // directly + via the authenticated path's header.
        $user = User::factory()->create();
        Cache::put("rate_violations:u:{$user->id}", 3, RateLimitTier::VIOLATION_TTL_SECONDS);

        $anonTier = RateLimitTier::currentTier('ip:127.0.0.1');
        $userTier = RateLimitTier::currentTier("u:{$user->id}");
        $this->assertSame('normal', RateLimitTier::tierLabel($anonTier));
        $this->assertSame('reduced_2', RateLimitTier::tierLabel($userTier));

        // Authenticated round-trip surfaces the tier header.
        $authed = $this->actingAs($user)->getJson('/muscles');
        $authed->assertOk();
        $authed->assertHeader('X-RateLimit-Tier', 'reduced_2');
    }

    public function test_exceeding_limit_logs_structured_violation_entry(): void
    {
        $user = User::factory()->create();
        $key = "u:{$user->id}";

        // Saturate the cache counter so the next request is over the limit.
        app('Illuminate\Cache\RateLimiter')->hit("rl:api_read:{$key}", 60);
        for ($i = 0; $i < 120; $i++) {
            app('Illuminate\Cache\RateLimiter')->hit("rl:api_read:{$key}", 60);
        }

        Log::shouldReceive('channel')->with('rate_limit')->andReturnSelf();
        Log::shouldReceive('info')
            ->once()
            ->withArgs(function (string $event, array $context) use ($key) {
                return $event === 'rate_limit_violation'
                    && $context['key'] === $key
                    && $context['tier_after'] === 'reduced_1'
                    && $context['violations'] === 1;
            });

        $response = $this->actingAs($user)->getJson('/muscles');

        $response->assertStatus(429);
        $response->assertHeader('X-RateLimit-Tier', 'reduced_1');
    }

    public function test_auth_login_uses_progressive_auth_five_per_minute(): void
    {
        // Six rapid login attempts from the same IP — `progressive:auth`
        // applies RateLimitTier::LIMITS['auth'] = 5/min on each tier, so the
        // 6th crosses the cap. The nginx `auth` zone is bypassed in tests
        // (no actual network), so the enforcement here is purely at the
        // Laravel layer.
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/auth/login', [
                'email' => "user{$i}@example.com",
                'password' => 'bogus-password',
            ])->assertStatus(422);
        }

        $response = $this->postJson('/auth/login', [
            'email' => 'user6@example.com',
            'password' => 'bogus-password',
        ]);

        $response->assertStatus(429);
    }

    public function test_auth_route_emits_progressive_tier_headers_on_429(): void
    {
        // Feature 05 applied stock `throttle:auth` to /auth/login, which
        // emits X-RateLimit-Limit / X-Remaining but NOT X-RateLimit-Tier.
        // The FE rate-limit store returns early on unknown tier, so login
        // 429s never reached the banner/modal. Phase 2.1 swapped to
        // `progressive:auth` — every rejection now carries the full tier
        // header set.
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/auth/login', [
                'email' => "user{$i}@example.com",
                'password' => 'bogus-password',
            ])->assertStatus(422);
        }

        $response = $this->postJson('/auth/login', [
            'email' => 'user6@example.com',
            'password' => 'bogus-password',
        ]);

        $response->assertStatus(429);
        $response->assertHeader('X-RateLimit-Limit', '5');
        $response->assertHeader('X-RateLimit-Tier', 'reduced_1');
        $response->assertHeader('X-RateLimit-Reset', (string) RateLimitTier::VIOLATION_TTL_SECONDS);
        $this->assertGreaterThanOrEqual(1, (int) $response->headers->get('Retry-After'));
    }

    public function test_auth_route_violations_feed_the_shared_progressive_counter(): void
    {
        // One prior violation on the shared IP key — the /auth/login response
        // should surface the current tier even on a successful (422) rejection,
        // so downstream UX (banner / modal) stays in sync with the same
        // counter an api_read/api_write 429 would drive.
        $key = 'ip:127.0.0.1'; // Symfony's default test client IP.
        Cache::put("rate_violations:{$key}", 1, RateLimitTier::VIOLATION_TTL_SECONDS);

        $response = $this->postJson('/auth/login', [
            'email' => 'anyone@example.com',
            'password' => 'bogus-password',
        ]);

        $response->assertStatus(422);
        $response->assertHeader('X-RateLimit-Tier', 'reduced_1');
        $response->assertHeader('X-RateLimit-Limit', '5');
    }

    public function test_auth_route_honours_active_ban(): void
    {
        // Ten prior violations put the IP into the 30-minute banned state.
        // /auth/login must 429 with tier=banned, same as any api_* endpoint.
        $key = 'ip:127.0.0.1';
        Cache::put("rate_violations:{$key}", 10, RateLimitTier::VIOLATION_TTL_SECONDS);
        Cache::put(
            "rate_banned:{$key}",
            time() + RateLimitTier::BAN_TTL_SECONDS,
            RateLimitTier::BAN_TTL_SECONDS,
        );

        $response = $this->postJson('/auth/login', [
            'email' => 'anyone@example.com',
            'password' => 'bogus-password',
        ]);

        $response->assertStatus(429);
        $response->assertHeader('X-RateLimit-Tier', 'banned');
        $this->assertGreaterThanOrEqual(1, (int) $response->headers->get('Retry-After'));
    }
}
