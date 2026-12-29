<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Verifies that the `verified` middleware blocks unverified users from
 * every guarded route. Tests a representative slice of routes from each
 * domain (auth, exercises, bundles, workouts, programs, follows, feed,
 * logs, active programs, stars) — the gate is applied at the middleware
 * group level, so this catches a regression where someone moves a route
 * out of the `auth + verified` group by accident.
 *
 * Routes that are intentionally accessible to unverified users:
 *   - GET  /auth/user
 *   - POST /auth/logout
 *   - POST /auth/email/resend
 *
 * Those are tested separately (in LogoutTest, GetAuthUserTest, etc.) and
 * NOT included here.
 */
class VerificationGateTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<string, array{0: string, 1: string, 2: array<string, mixed>}>
     */
    public static function guardedRoutesProvider(): array
    {
        return [
            // Auth — guarded mutations.
            'PUT /auth/user' => ['put', '/auth/user', ['bio' => 'hi']],
            'PUT /auth/password' => ['put', '/auth/password', [
                'current_password' => 'whatever',
                'password' => 'newpassword',
                'password_confirmation' => 'newpassword',
            ]],
            'POST /auth/logout-others' => ['post', '/auth/logout-others', ['password' => 'whatever']],

            // Follows.
            'POST /users/{username}/follow' => ['post', '/users/someone/follow', []],
            'DELETE /users/{username}/follow' => ['delete', '/users/someone/follow', []],

            // Unified library — list (own). Replaces the 4 per-type own-
            // index canaries retired by the 2026-04-24 library + filter
            // rework. POST routes stay per-type (nested under
            // /users/{username}/) because creation is scoped to a specific
            // asset type.
            'GET /library' => ['get', '/library', []],
            'POST /users/{username}/exercises' => ['post', '/users/someone/exercises', []],
            'POST /users/{username}/exercise-bundles' => ['post', '/users/someone/exercise-bundles', []],
            'POST /users/{username}/workouts' => ['post', '/users/someone/workouts', []],
            'POST /users/{username}/programs' => ['post', '/users/someone/programs', []],

            // Feed.
            'GET /feed' => ['get', '/feed', []],

            // Active programs.
            'GET /active-programs' => ['get', '/active-programs', []],
            'POST /active-programs' => ['post', '/active-programs', []],

            // Workout logs.
            'GET /workout-logs' => ['get', '/workout-logs', []],
            'POST /workout-logs' => ['post', '/workout-logs', []],

            // Starred list.
            'GET /user/starred' => ['get', '/user/starred', []],
        ];
    }

    #[DataProvider('guardedRoutesProvider')]
    public function test_unverified_user_is_blocked_with_403(
        string $method,
        string $url,
        array $payload
    ): void {
        // Create the unverified user we're acting as AND a placeholder
        // user named `someone` so the `/users/{username}/...` URL
        // segments in the data provider actually resolve to a real
        // user. Without a real user, SubstituteBindings middleware
        // returns 404 BEFORE the `verified` middleware runs — which
        // means we'd be testing route-model-binding behaviour instead
        // of the verification gate.
        $user = User::factory()->unverified()->create();
        User::factory()->create(['username' => 'someone']);

        $response = $this->actingAs($user)->json(strtoupper($method), $url, $payload);

        $response->assertStatus(403);
    }
}
