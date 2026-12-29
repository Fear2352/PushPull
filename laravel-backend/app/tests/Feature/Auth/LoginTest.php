<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `POST /auth/login`.
 *
 * Verifies the credential check (correct password → 200 + UserResource,
 * wrong password → 422 with `email` field error, unknown email → same
 * 422 to avoid leaking which emails exist), the response shape, and
 * the auth state after a successful login.
 */
class LoginTest extends TestCase
{
    use RefreshDatabase;

    public function test_user_can_login_with_valid_credentials(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.id', $user->id);
        $response->assertJsonPath('data.email', 'alice@example.com');
        $response->assertJsonStructure([
            'data' => ['id', 'username', 'email', 'email_verified_at', 'bio', 'created_at'],
        ]);
        $this->assertAuthenticatedAs($user);
    }

    public function test_login_works_for_unverified_user(): void
    {
        // Login should succeed even for unverified users — the verification
        // gate kicks in only when they try to access guarded routes. This
        // lets the frontend route them to the verify-email screen.
        $user = User::factory()->unverified()->create([
            'email' => 'unverified@example.com',
            'password' => 'correct-password',
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'unverified@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.email_verified_at', null);
        $this->assertAuthenticatedAs($user);
    }

    public function test_wrong_password_is_rejected(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
        $this->assertGuest();
    }

    public function test_unknown_email_returns_same_422_as_wrong_password(): void
    {
        // Both wrong-password and unknown-email return the same shape
        // ("The provided credentials are incorrect.") to avoid leaking
        // which email addresses are registered.
        $response = $this->postJson('/auth/login', [
            'email' => 'nobody@example.com',
            'password' => 'any-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
        $this->assertGuest();
    }

    public function test_missing_email_returns_validation_error(): void
    {
        $response = $this->postJson('/auth/login', [
            'password' => 'any-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_missing_password_returns_validation_error(): void
    {
        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_invalid_email_format_returns_validation_error(): void
    {
        $response = $this->postJson('/auth/login', [
            'email' => 'not-an-email',
            'password' => 'any-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }
}
