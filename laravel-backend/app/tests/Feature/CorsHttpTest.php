<?php

namespace Tests\Feature;

use Illuminate\Http\Middleware\HandleCors;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Reaudit Testing Infra Phase 5 (RT-04, RT-05).
 *
 * Exercises the real Laravel CORS middleware via the test HTTP client —
 * the `CorsConfigTest` covers the env-var parser, but only an end-to-end
 * HTTP test catches the case where the middleware is unattached or a
 * CORS-relevant config field drifts. A request to a real route with an
 * `Origin` header must round-trip through `HandleCors` and emit the
 * matching `Access-Control-Allow-Origin` response header.
 *
 * The `/up` health route is the cheapest authed/unauthed-agnostic
 * endpoint in the stack — it avoids touching the DB or session, so these
 * assertions stay focused on CORS behaviour alone.
 */
class CorsHttpTest extends TestCase
{
    /**
     * @return array<string, array{0: string|null}>
     */
    public static function originsProvider(): array
    {
        return [
            'canonical origin' => ['https://push-pull.dev'],
            'www subdomain (redirect-only at nginx)' => ['https://www.push-pull.dev'],
            'evil origin' => ['https://evil.com'],
            'server-to-server (no Origin)' => [null],
        ];
    }

    /**
     * Regression pin: when `allowed_origins` contains exactly one entry,
     * the CORS middleware (fruitcake/php-cors) takes the "safe single
     * origin" branch at `CorsService::configureAllowedOrigin` — it emits
     * `Access-Control-Allow-Origin: <that origin>` on every response,
     * regardless of the request Origin. Browser-side, that's still safe:
     * the browser compares the response ACAO against the request Origin
     * and blocks mismatches itself. Nginx's `cors-map` 403 is the second
     * line of defence (exercised by the E2E `cors.spec.ts`, because only
     * a real browser + real nginx can verify it).
     *
     * What this test pins: the middleware is wired up and the single
     * allow-list entry is `https://push-pull.dev`. A regression to a
     * wildcard or an extra origin would change the emitted value.
     *
     * @param  string|null  $origin  request Origin header (null = omitted)
     */
    #[DataProvider('originsProvider')]
    public function test_cors_single_origin_is_always_emitted(?string $origin): void
    {
        // Pin the env value so the test is independent of the local
        // .env.dev contents. HandleCors re-reads `config('cors')` on
        // every request, so a runtime config() override takes effect.
        config([
            'cors.allowed_origins' => ['https://push-pull.dev'],
            'cors.supports_credentials' => true,
        ]);

        $headers = $origin !== null ? ['Origin' => $origin] : [];

        $response = $this->get('/up', $headers);

        $response->assertOk();

        $this->assertSame(
            'https://push-pull.dev',
            $response->headers->get('Access-Control-Allow-Origin'),
            'single-origin allow-list must always emit the canonical origin — '
            ."request Origin was: ".($origin ?? 'null')
        );
    }

    /**
     * Additional guard: swap the config to a two-origin allow-list and
     * verify the "dynamic" branch at CorsService::configureAllowedOrigin
     * fires — ACAO must only be set when the request Origin matches.
     * This pins that the allow-list semantics stay correct if we ever
     * grow the list again (e.g. staging domain). Without this guard, a
     * future config with `['push-pull.dev', 'staging.push-pull.dev']`
     * could accidentally echo an unrelated Origin.
     */
    public function test_multi_origin_allow_list_rejects_unknown_origin(): void
    {
        config([
            'cors.allowed_origins' => [
                'https://push-pull.dev',
                'https://staging.push-pull.dev',
            ],
            'cors.supports_credentials' => true,
        ]);

        // Canonical origin: echoed.
        $allowed = $this->get('/up', ['Origin' => 'https://push-pull.dev']);
        $allowed->assertOk();
        $this->assertSame(
            'https://push-pull.dev',
            $allowed->headers->get('Access-Control-Allow-Origin')
        );

        // Unknown origin: no ACAO header.
        $blocked = $this->get('/up', ['Origin' => 'https://evil.com']);
        $blocked->assertOk();
        $this->assertNull(
            $blocked->headers->get('Access-Control-Allow-Origin'),
            'multi-origin allow-list must drop the CORS header for unknown origins'
        );
    }

    /**
     * Preflight pin: OPTIONS requests with the canonical origin must
     * return 204/200 and carry the credential flag + methods list that
     * the frontend's `withCredentials: true` axios flow depends on.
     */
    public function test_preflight_for_canonical_origin(): void
    {
        config([
            'cors.allowed_origins' => ['https://push-pull.dev'],
            'cors.supports_credentials' => true,
            'cors.allowed_methods' => ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        ]);

        $response = $this->call('OPTIONS', '/auth/login', [], [], [], [
            'HTTP_ORIGIN' => 'https://push-pull.dev',
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST',
            'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'X-XSRF-TOKEN, Content-Type',
        ]);

        $this->assertContains(
            $response->getStatusCode(),
            [200, 204],
            'preflight must succeed'
        );
        $this->assertSame(
            'https://push-pull.dev',
            $response->headers->get('Access-Control-Allow-Origin')
        );
        $this->assertSame('true', $response->headers->get('Access-Control-Allow-Credentials'));
        $this->assertStringContainsString(
            'POST',
            (string) $response->headers->get('Access-Control-Allow-Methods')
        );
    }

    /**
     * Attachment pin: the `HandleCors` middleware must be in Laravel's
     * global middleware stack. An accidental removal would silently open
     * the API to any origin — the parser + HTTP tests above assume the
     * middleware runs at all, so this test pins that assumption.
     */
    public function test_handle_cors_middleware_is_globally_attached(): void
    {
        $kernel = $this->app->make(\Illuminate\Contracts\Http\Kernel::class);

        $reflection = new \ReflectionClass($kernel);
        $property = $reflection->getProperty('middleware');
        $property->setAccessible(true);

        /** @var array<int, class-string> $middleware */
        $middleware = $property->getValue($kernel);

        $this->assertContains(
            HandleCors::class,
            $middleware,
            'HandleCors must stay in the global middleware stack — removing it'
            .' silently opens the API to every origin'
        );
    }
}
