<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `POST /auth/logout-others`.
 *
 * Requires password confirmation in the body. Uses Laravel's built-in
 * `Auth::guard('web')->logoutOtherDevices()` which invalidates all OTHER
 * sessions for the user (the current session stays active). Wrong password
 * returns 422 with a clean validation error.
 */
class LogoutOthersTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_user_can_logout_other_devices(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->postJson('/auth/logout-others', [
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJson(['message' => 'All other sessions have been logged out.']);
    }

    public function test_wrong_password_returns_422(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->postJson('/auth/logout-others', [
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'The provided password is incorrect.']);
    }

    public function test_missing_password_returns_422(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->postJson('/auth/logout-others', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_unauthenticated_request_returns_401(): void
    {
        $response = $this->postJson('/auth/logout-others', [
            'password' => 'any',
        ]);

        $response->assertStatus(401);
    }

    public function test_unverified_user_returns_403(): void
    {
        // logout-others is INSIDE the verified middleware group — unverified
        // users can call /auth/logout but not /auth/logout-others.
        $user = User::factory()->unverified()->create([
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->postJson('/auth/logout-others', [
            'password' => 'correct-password',
        ]);

        $response->assertStatus(403);
    }
}
