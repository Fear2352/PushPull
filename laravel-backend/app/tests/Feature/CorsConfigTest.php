<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * Reaudit 1 M6 regression guard.
 *
 * `config/cors.php` parses `CORS_ALLOWED_ORIGINS` as a comma-separated
 * list. This test exercises the parser directly with a variety of
 * inputs so a regression to the old singular-env-var behaviour is
 * caught at test time rather than production.
 *
 * The config file is required at test time (not cached) so `env()`
 * resolves dynamically per test.
 */
class CorsConfigTest extends TestCase
{
    /**
     * @return array<string, array{0: string|null, 1: array<int, string>}>
     */
    public static function originsProvider(): array
    {
        return [
            'default fallback when env unset' => [
                null,
                ['https://push-pull.dev'],
            ],
            'single origin' => [
                'https://push-pull.dev',
                ['https://push-pull.dev'],
            ],
            'two origins with space' => [
                'https://push-pull.dev, https://www.push-pull.dev',
                ['https://push-pull.dev', 'https://www.push-pull.dev'],
            ],
            'two origins no space' => [
                'https://push-pull.dev,https://www.push-pull.dev',
                ['https://push-pull.dev', 'https://www.push-pull.dev'],
            ],
            'trailing comma tolerated' => [
                'https://push-pull.dev,',
                ['https://push-pull.dev'],
            ],
            'empty string falls back to default' => [
                '',
                ['https://push-pull.dev'],
            ],
            'three origins' => [
                'https://push-pull.dev,https://www.push-pull.dev,https://staging.push-pull.dev',
                [
                    'https://push-pull.dev',
                    'https://www.push-pull.dev',
                    'https://staging.push-pull.dev',
                ],
            ],
        ];
    }

    /**
     * @dataProvider originsProvider
     *
     * @param  array<int, string>  $expected
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('originsProvider')]
    public function test_cors_allowed_origins_parser(?string $envValue, array $expected): void
    {
        if ($envValue === null) {
            putenv('CORS_ALLOWED_ORIGINS');
            unset($_ENV['CORS_ALLOWED_ORIGINS'], $_SERVER['CORS_ALLOWED_ORIGINS']);
        } else {
            putenv("CORS_ALLOWED_ORIGINS={$envValue}");
            $_ENV['CORS_ALLOWED_ORIGINS'] = $envValue;
            $_SERVER['CORS_ALLOWED_ORIGINS'] = $envValue;
        }

        $cors = require base_path('config/cors.php');

        $this->assertSame($expected, $cors['allowed_origins']);
    }
}
