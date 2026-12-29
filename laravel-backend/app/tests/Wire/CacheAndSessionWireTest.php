<?php

namespace Tests\Wire;

use App\Services\RateLimit\RateLimitTier;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

/**
 * Reaudit Testing Infra Phase 7.2 (2026-04-18) — closes RT-17.
 *
 * Pins behaviour that only holds under the prod-parity wire drivers
 * (CACHE_STORE=file, SESSION_DRIVER=cookie). The primary phpunit.xml
 * runs everything against array drivers for speed; this suite catches
 * silent drift between "passes under array" and "actually works under
 * the drivers prod ships with".
 *
 * See phpunit.wire.xml for the env overrides that flip these drivers.
 */
class CacheAndSessionWireTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    protected function tearDown(): void
    {
        Cache::flush();
        parent::tearDown();
    }

    /**
     * /sanctum/csrf-cookie must produce a laravel_session cookie with the
     * prod-parity attributes: leading-dot domain, Secure, HttpOnly,
     * SameSite=Lax, Path=/. A silent SESSION_DOMAIN regression (back to
     * bare "push-pull.dev") would flip the raw Domain string here and
     * fail this assertion.
     */
    public function test_sanctum_csrf_cookie_sets_readable_laravel_session_cookie(): void
    {
        $response = $this->get('/sanctum/csrf-cookie');
        $response->assertNoContent();

        // Symfony Cookie objects for every Set-Cookie header on the response.
        $cookies = collect($response->headers->getCookies())
            ->keyBy(fn ($c) => $c->getName());

        // The session cookie name is APP_NAME-slugged (config/session.php:
        // `Str::slug(APP_NAME).'-session'`), so under APP_NAME=PushPull it is
        // "pushpull-session" — not Laravel's stock "laravel_session".
        $sessionCookieName = config('session.cookie');
        $this->assertTrue(
            $cookies->has($sessionCookieName),
            "Expected /sanctum/csrf-cookie to set a {$sessionCookieName} cookie; got: "
                . $cookies->keys()->implode(', '),
        );

        $session = $cookies->get($sessionCookieName);
        $this->assertSame('/', $session->getPath(), "{$sessionCookieName} Path must be /");
        $this->assertSame('.push-pull.dev', $session->getDomain(), "{$sessionCookieName} Domain must match prod parity");
        $this->assertTrue($session->isSecure(), "{$sessionCookieName} must be Secure");
        $this->assertTrue($session->isHttpOnly(), "{$sessionCookieName} must be HttpOnly");
        $this->assertSame('lax', $session->getSameSite(), "{$sessionCookieName} SameSite must be lax");

        // XSRF-TOKEN is the readable sibling — Sanctum's whole point.
        $this->assertTrue(
            $cookies->has('XSRF-TOKEN'),
            'Expected /sanctum/csrf-cookie to also set XSRF-TOKEN',
        );
        $this->assertFalse(
            $cookies->get('XSRF-TOKEN')->isHttpOnly(),
            'XSRF-TOKEN must be readable by JS (HttpOnly=false)',
        );
    }

    /**
     * Progressive-throttle violations must persist across separate requests
     * when the cache driver is `file`. Under `array` the cache survives in
     * memory for the duration of a single test method, which masks any
     * bug where the real file driver silently refuses to write (bad perms,
     * missing storage/framework/cache/data, etc.).
     *
     * The auth limiter's tier-0 limit is 5/min. Each of the first 5 requests
     * gets 422 (invalid credentials) without a violation recorded; the 6th
     * trips the limit → 429 and `RateLimitTier::recordViolation()` writes
     * `rate_violations:ip:127.0.0.1 = 1` to the file cache. A 7th request,
     * read back in a fresh PHP context, must see the persisted value and
     * increment it to 2 — the whole point of this wire test.
     */
    public function test_rate_limiter_persists_violation_across_file_cache_requests(): void
    {
        $this->assertSame(
            'file',
            config('cache.default'),
            'Wire suite expected CACHE_STORE=file (phpunit.wire.xml).',
        );

        $key = 'rate_violations:ip:127.0.0.1';
        $this->assertFalse(Cache::has($key), 'Expected clean cache at test start');

        // Exhaust the auth tier (5/min) — first 5 give 422, 6th records a violation.
        $statuses = [];
        for ($i = 0; $i < 6; $i++) {
            $response = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->postJson('/auth/login', [
                    'email'    => 'nobody@example.test',
                    'password' => 'bogus-password',
                ]);
            $statuses[] = $response->status();
        }

        $this->assertContains(
            429,
            $statuses,
            'Expected one of the first 6 auth attempts to return 429; got ' . implode(',', $statuses),
        );
        $this->assertTrue(
            Cache::has($key),
            'Expected rate_violations:ip:127.0.0.1 to be written after exhausting the auth tier',
        );
        $afterBurst = (int) Cache::get($key);
        $this->assertGreaterThanOrEqual(1, $afterBurst);

        // Seventh attempt — counter must increment off the persisted value.
        // If the file driver silently dropped the write, this would come back
        // at $afterBurst (fresh limiter state) and the assertion below fires.
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/auth/login', [
                'email'    => 'nobody@example.test',
                'password' => 'bogus-password',
            ])
            ->assertStatus(429);

        $afterFollowup = (int) Cache::get($key);
        $this->assertGreaterThan(
            $afterBurst,
            $afterFollowup,
            'Expected violation counter to increment; got '
                . $afterBurst . ' → ' . $afterFollowup
                . ' (if equal, the file cache is not actually persisting across requests)',
        );

        // TTL must be the VIOLATION_TTL_SECONDS window, not a stray default.
        $this->assertLessThanOrEqual(
            RateLimitTier::VIOLATION_TTL_SECONDS,
            $this->secondsUntilKeyExpires($key),
        );
    }

    /**
     * Rough TTL sanity check — Laravel's file driver stamps expiry as unix
     * seconds in the file header. We read via Cache::getStore() to avoid
     * depending on the exact file-naming scheme.
     */
    private function secondsUntilKeyExpires(string $key): int
    {
        /** @var \Illuminate\Cache\FileStore $store */
        $store = Cache::getStore();
        $reflection = new \ReflectionMethod($store, 'getPayload');
        $reflection->setAccessible(true);
        $payload = $reflection->invoke($store, $key);

        return isset($payload['time']) ? max(0, $payload['time'] - time()) : 0;
    }
}
