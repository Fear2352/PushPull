<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Regression tests for `GET /auth/user`.
 *
 * The `bio` field was added to `UserResource` in the Phase 8 backend
 * additions (Audit 20). These tests lock the response shape so that a
 * future change to the resource cannot silently drop the field — the
 * frontend Settings page (Phase 8.6) reads `data.bio` directly off the
 * `/auth/user` response to hydrate its bio textarea.
 */
class GetAuthUserTest extends TestCase
{
    use RefreshDatabase;

    public function test_response_includes_bio_field(): void
    {
        $user = User::factory()->create([
            'bio' => 'Powerlifter and dog dad.',
        ]);

        $response = $this->actingAs($user)->getJson('/auth/user');

        $response->assertOk();
        $response->assertJsonPath('data.bio', 'Powerlifter and dog dad.');
        $response->assertJsonStructure([
            'data' => [
                'id',
                'username',
                'email',
                'email_verified_at',
                'bio',
                'created_at',
            ],
        ]);
    }

    public function test_bio_is_null_when_unset(): void
    {
        $user = User::factory()->create(['bio' => null]);

        $response = $this->actingAs($user)->getJson('/auth/user');

        $response->assertOk();
        $response->assertJsonPath('data.bio', null);
    }

    public function test_unauthenticated_request_returns_401(): void
    {
        $response = $this->getJson('/auth/user');

        $response->assertStatus(401);
    }
}
