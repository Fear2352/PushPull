<?php

namespace Tests\Feature;

use App\Services\RateLimit\RateLimitTier;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

/**
 * Reaudit Features 01–09 / H1 regression — client IP must reach Laravel.
 *
 * Before the fix, `include fastcgi_params;` in nginx set REMOTE_ADDR to the
 * nginx container's bridge-network address, so every anonymous request
 * produced the same `ip:{nginx_container_ip}` rate-limit cache key. One bad
 * actor could flip the entire anonymous population into `reduced_*` /
 * `banned`. The fix overrides REMOTE_ADDR at the nginx FastCGI layer with
 * the real TCP client IP (nginx's `$remote_addr`).
 *
 * These tests pin the Laravel-side invariant: given a correctly-set
 * REMOTE_ADDR, distinct client IPs produce distinct rate-limit cache keys
 * and do not share counters. Phase 1.1 / H1.
 */
class RateLimitClientIpTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    public function test_key_for_anonymous_request_uses_real_remote_addr(): void
    {
        $request = Request::create('/muscles', 'GET', [], [], [], [
            'REMOTE_ADDR' => '1.2.3.4',
        ]);

        $this->assertSame('ip:1.2.3.4', RateLimitTier::keyFor($request));
    }

    public function test_distinct_remote_addrs_produce_distinct_cache_keys(): void
    {
        $a = Request::create('/muscles', 'GET', [], [], [], ['REMOTE_ADDR' => '1.2.3.4']);
        $b = Request::create('/muscles', 'GET', [], [], [], ['REMOTE_ADDR' => '5.6.7.8']);

        $this->assertNotSame(RateLimitTier::keyFor($a), RateLimitTier::keyFor($b));
        $this->assertSame('ip:1.2.3.4', RateLimitTier::keyFor($a));
        $this->assertSame('ip:5.6.7.8', RateLimitTier::keyFor($b));
    }

    public function test_distinct_anonymous_ips_do_not_share_counter(): void
    {
        // Auth-wall unification (2026-04-28): we can no longer observe
        // anonymous tier headers via /muscles (auth:sanctum intercepts before
        // the response cycle gets a chance to attach them). Instead, assert
        // the keying directly through RateLimitTier — IP A's poisoned counter
        // must not affect IP B's tier resolution.
        Cache::put(
            'rate_violations:ip:1.2.3.4',
            3,
            RateLimitTier::VIOLATION_TTL_SECONDS,
        );

        $poisonedTier = RateLimitTier::currentTier('ip:1.2.3.4');
        $cleanTier = RateLimitTier::currentTier('ip:5.6.7.8');

        $this->assertSame(RateLimitTier::tierLabel($poisonedTier), 'reduced_2');
        $this->assertSame(RateLimitTier::tierLabel($cleanTier), 'normal');
    }

    public function test_auth_login_is_keyed_per_client_ip(): void
    {
        // Five rapid /auth/login attempts from IP A exhaust the per-IP bucket.
        for ($i = 0; $i < 5; $i++) {
            $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.1'])
                ->postJson('/auth/login', [
                    'email'    => "user{$i}@example.com",
                    'password' => 'bogus-password',
                ]);
        }

        $saturated = $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.1'])
            ->postJson('/auth/login', [
                'email'    => 'user6@example.com',
                'password' => 'bogus-password',
            ]);
        $saturated->assertStatus(429);

        // A first attempt from a different IP must NOT inherit IP A's bucket.
        $fresh = $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.2'])
            ->postJson('/auth/login', [
                'email'    => 'user7@example.com',
                'password' => 'bogus-password',
            ]);
        $this->assertNotSame(429, $fresh->status());
    }
}
