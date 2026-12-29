<?php

namespace Tests\Feature\Auth;

use Illuminate\Http\Request;
use Laravel\Sanctum\Http\Middleware\EnsureFrontendRequestsAreStateful;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Reaudit Testing Infra Phase 7.3 (2026-04-18) — closes RT-18.
 *
 * Pin the prod Sanctum stateful-domain matching behaviour. The primary
 * phpunit.xml forces `SANCTUM_STATEFUL_DOMAINS=localhost,127.0.0.1` for
 * tests (so the test client's `Referer: http://localhost` is honoured by
 * `EnsureFrontendRequestsAreStateful`). Without an explicit parity test,
 * a regression that narrows or widens the prod allow-list would ship
 * silently — tests still pass against the `localhost` test list.
 *
 * The canonical prod list (post Phase 5 / Phase 7.3) is single-valued:
 * `push-pull.dev`. www.push-pull.dev is nginx-redirect-only and the
 * nginx cors-map 403s any Origin=https://www.* request before Laravel
 * runs, so www statefulness is dead config. This test overrides
 * `config('sanctum.stateful')` to the canonical prod list per test and
 * verifies each of four Referer cases matches the documented decision.
 */
class SanctumStatefulDomainTest extends TestCase
{
    /**
     * @return array<string, array{0: string, 1: bool}>
     */
    public static function refererProvider(): array
    {
        return [
            'bare push-pull.dev — stateful'           => ['https://push-pull.dev', true],
            'push-pull.dev subpath — stateful'        => ['https://push-pull.dev/discover', true],
            'www.push-pull.dev — NOT stateful'        => ['https://www.push-pull.dev', false],
            'www subpath — NOT stateful'              => ['https://www.push-pull.dev/login', false],
            'http push-pull.dev — stateful'           => ['http://push-pull.dev', true],
            'evil.com — NOT stateful'                 => ['https://evil.com', false],
            'lookalike push-pull.dev.evil.com — NOT'  => ['https://push-pull.dev.evil.com', false],
            'empty referer — NOT stateful'            => ['', false],
        ];
    }

    #[DataProvider('refererProvider')]
    public function test_from_frontend_matches_canonical_prod_allow_list(string $referer, bool $expectedStateful): void
    {
        // Override the test-env allow-list (localhost,127.0.0.1 from phpunit.xml)
        // with the canonical prod value so this test actually exercises the
        // prod matcher, not the test-env one.
        config(['sanctum.stateful' => ['push-pull.dev']]);

        $server = [];
        if ($referer !== '') {
            $server['HTTP_REFERER'] = $referer;
        }
        $request = Request::create('/auth/user', 'GET', [], [], [], $server);

        $this->assertSame(
            $expectedStateful,
            EnsureFrontendRequestsAreStateful::fromFrontend($request),
            "Expected Referer '{$referer}' to be "
                . ($expectedStateful ? 'stateful' : 'NOT stateful')
                . ' against canonical allow-list [push-pull.dev]',
        );
    }

    /**
     * Sanity check: confirm the primary phpunit.xml allow-list (localhost) is
     * what is loaded when no per-test override runs. If this starts failing,
     * phpunit.xml's `<env name="SANCTUM_STATEFUL_DOMAINS">` was narrowed and
     * the TestCase's default `Referer: http://localhost` will start producing
     * "Session store not set on request" 500s in login/logout tests.
     */
    public function test_test_env_allow_list_is_localhost(): void
    {
        $stateful = config('sanctum.stateful');
        $this->assertContains('localhost', $stateful);
        $this->assertContains('127.0.0.1', $stateful);
    }
}
