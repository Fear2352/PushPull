<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `POST /auth/logout`.
 *
 * Logout is intentionally accessible to BOTH verified and unverified users
 * (so unverified users can still get out without verifying first). It clears
 * the auth state and returns a success message.
 */
class LogoutTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_user_can_logout(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->postJson('/auth/logout');

        $response->assertOk();
        $response->assertJson(['message' => 'Logged out successfully.']);
    }

    public function test_unauthenticated_logout_returns_401(): void
    {
        $response = $this->postJson('/auth/logout');

        $response->assertStatus(401);
    }

    public function test_unverified_user_can_still_logout(): void
    {
        // Logout is one of the three routes accessible without email
        // verification (alongside GET /auth/user and POST /auth/email/resend).
        $user = User::factory()->unverified()->create();

        $response = $this->actingAs($user)->postJson('/auth/logout');

        $response->assertOk();
    }
}
