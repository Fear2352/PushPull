<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Auth\Events\OtherDeviceLogout;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ChangePasswordTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_user_can_change_password(): void
    {
        $user = User::factory()->create([
            'password' => 'old-password-123',
        ]);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password-123',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertOk();
        $response->assertJson([
            'message' => 'Password updated successfully. All other sessions have been signed out.',
        ]);
        $this->assertTrue(Hash::check('new-password-456', $user->fresh()->password));
    }

    public function test_wrong_current_password_returns_422(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'wrong-password',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['current_password']);
        $this->assertTrue(Hash::check('correct-password', $user->fresh()->password));
    }

    public function test_password_must_be_at_least_8_chars(): void
    {
        $user = User::factory()->create(['password' => 'old-password']);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password',
            'password' => 'short',
            'password_confirmation' => 'short',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_password_confirmation_must_match(): void
    {
        $user = User::factory()->create(['password' => 'old-password']);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password',
            'password' => 'new-password-456',
            'password_confirmation' => 'different-confirmation',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_current_password_is_required(): void
    {
        $user = User::factory()->create(['password' => 'old-password']);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['current_password']);
    }

    public function test_unauthenticated_request_is_rejected(): void
    {
        $response = $this->putJson('/auth/password', [
            'current_password' => 'old',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(401);
    }

    public function test_unverified_user_is_rejected(): void
    {
        $user = User::factory()->unverified()->create([
            'password' => 'old-password',
        ]);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(403);
    }

    /**
     * Auth-hardening (2FA Phase A, 2026-04-25): a successful password
     * change must invalidate every other session for the user.
     *
     * The controller calls `Auth::guard('web')->logoutOtherDevices()`,
     * which fires the `OtherDeviceLogout` event AND re-hashes the user's
     * password so the `AuthenticateSession` middleware fails any other
     * session whose stored `password_hash_web` doesn't match. The current
     * session is preserved by design.
     *
     * Tests run with `SESSION_DRIVER=array` (no real sessions table rows
     * to delete), so we assert the canonical signal that
     * `logoutOtherDevices` fired: the dispatched `OtherDeviceLogout`
     * event for this user.
     */
    public function test_change_password_invalidates_other_sessions(): void
    {
        Event::fake([OtherDeviceLogout::class]);

        $user = User::factory()->create([
            'password' => 'old-password-123',
        ]);

        $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password-123',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ])->assertOk();

        Event::assertDispatched(
            OtherDeviceLogout::class,
            fn (OtherDeviceLogout $e): bool => $e->user->is($user),
        );
    }

    public function test_change_password_preserves_current_session(): void
    {
        $user = User::factory()->create([
            'password' => 'old-password-123',
        ]);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password-123',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertOk();

        // Current session still authenticates after the change. With
        // `SESSION_DRIVER=array` and `actingAs`, the authenticated user
        // context survives the request; a follow-up authed call still
        // returns 200 rather than 401.
        $this->assertAuthenticatedAs($user);
        $this->actingAs($user)->getJson('/auth/user')->assertOk();
    }

    public function test_change_password_response_announces_session_invalidation(): void
    {
        $user = User::factory()->create([
            'password' => 'old-password-123',
        ]);

        $response = $this->actingAs($user)->putJson('/auth/password', [
            'current_password' => 'old-password-123',
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertOk();
        $response->assertJson([
            'message' => 'Password updated successfully. All other sessions have been signed out.',
        ]);
    }
}
