<?php

namespace Tests\Feature;

use App\Http\Middleware\EnsureIdempotency;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * Regression guard for Reaudit 1 M12.
 *
 * The `idempotent` middleware is always wired inside the auth+verified
 * group in the real app, so `$request->user()` is non-null in practice.
 * The defensive check added in this phase makes sure that if someone ever
 * accidentally wires the middleware onto a route outside auth, we abort
 * 401 instead of throwing a TypeError on `null->id`.
 *
 * This test deliberately registers a throwaway route that has ONLY the
 * middleware — no `auth:sanctum`, no `verified` — so it exercises the
 * null-user path directly.
 */
class EnsureIdempotencyUnauthAbortTest extends TestCase
{
    use RefreshDatabase;

    public function test_idempotent_middleware_returns_401_when_user_is_null(): void
    {
        Route::post('/__test/idempotent-no-auth', function () {
            return response()->json(['ok' => true]);
        })->middleware(EnsureIdempotency::class);

        $response = $this->withHeader('Idempotency-Key', 'test-key-1234')
            ->postJson('/__test/idempotent-no-auth', []);

        $response->assertStatus(401);
    }
}
