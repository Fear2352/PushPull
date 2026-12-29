<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * Tests for `POST /auth/reset-password`.
 *
 * Invariants: valid token + new password → 200 + session cookie +
 * password updated + token row deleted. Invalid / expired / unknown
 * email → 422 with the same field error so the failure surface
 * cannot enumerate accounts.
 */
class ResetPasswordTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Helper: seed a password_reset_tokens row for `$email` with a raw
     * token. Returns the raw token so the test can round-trip it.
     */
    private function seedToken(string $email, ?Carbon $createdAt = null): string
    {
        $raw = \Illuminate\Support\Str::random(64);
        DB::table('password_reset_tokens')->updateOrInsert(
            ['email' => $email],
            [
                'email' => $email,
                'token' => Hash::make($raw),
                'created_at' => $createdAt ?? now(),
            ]
        );

        return $raw;
    }

    public function test_valid_token_resets_password_and_logs_user_in(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'old-password',
        ]);
        $raw = $this->seedToken('alice@example.com');

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.id', $user->id);
        $response->assertJsonStructure([
            'data' => ['id', 'username', 'email', 'email_verified_at', 'created_at'],
        ]);

        // Password rewritten.
        $this->assertTrue(Hash::check('new-password-456', $user->fresh()->password));
        // Token row burned.
        $this->assertDatabaseMissing('password_reset_tokens', ['email' => 'alice@example.com']);
        // Session login happened.
        $this->assertAuthenticatedAs($user);
    }

    public function test_wrong_token_returns_422(): void
    {
        User::factory()->create(['email' => 'alice@example.com']);
        $this->seedToken('alice@example.com');

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => str_repeat('x', 64),
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
        // Token row NOT burned on a failed attempt — re-issue needed if
        // the user wants another chance.
        $this->assertDatabaseHas('password_reset_tokens', ['email' => 'alice@example.com']);
        $this->assertGuest();
    }

    public function test_unknown_email_returns_same_422_as_bad_token(): void
    {
        $response = $this->postJson('/auth/reset-password', [
            'email' => 'ghost@example.com',
            'token' => str_repeat('x', 64),
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
        $this->assertGuest();
    }

    public function test_expired_token_returns_422_and_burns_row(): void
    {
        User::factory()->create(['email' => 'alice@example.com']);
        // 61 minutes ago — past Laravel's default 60-min expiry.
        $raw = $this->seedToken('alice@example.com', now()->subMinutes(61));

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
        // Expired row is deleted so attackers can't keep probing it.
        $this->assertDatabaseMissing('password_reset_tokens', ['email' => 'alice@example.com']);
        $this->assertGuest();
    }

    public function test_fresh_token_just_inside_window_succeeds(): void
    {
        User::factory()->create(['email' => 'alice@example.com']);
        $raw = $this->seedToken('alice@example.com', now()->subMinutes(59));

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ]);

        $response->assertOk();
    }

    public function test_password_must_be_at_least_8_chars(): void
    {
        User::factory()->create(['email' => 'alice@example.com']);
        $raw = $this->seedToken('alice@example.com');

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'short',
            'password_confirmation' => 'short',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_password_confirmation_must_match(): void
    {
        User::factory()->create(['email' => 'alice@example.com']);
        $raw = $this->seedToken('alice@example.com');

        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'different-confirmation',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_token_is_single_use(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'old',
        ]);
        $raw = $this->seedToken('alice@example.com');

        // First use — succeeds.
        $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ])->assertOk();

        // Second use — the token row is gone.
        $response = $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'another-password-789',
            'password_confirmation' => 'another-password-789',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_missing_required_fields_returns_422(): void
    {
        $response = $this->postJson('/auth/reset-password', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email', 'token', 'password']);
    }

    /**
     * Auth-hardening (2FA Phase A, 2026-04-25): a successful password
     * reset must wipe every other session for the user. The
     * freshly-issued session (this device) is preserved via
     * `id != $request->session()->getId()`.
     *
     * Sessions on UNRELATED users must NOT be touched.
     */
    public function test_reset_password_invalidates_other_sessions_for_user(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'old-password',
        ]);
        $other = User::factory()->create([
            'email' => 'bob@example.com',
        ]);
        $raw = $this->seedToken('alice@example.com');

        $this->seedSessionRow('alice-device-1', $user->id);
        $this->seedSessionRow('alice-device-2', $user->id);
        $this->seedSessionRow('bob-device-1', $other->id);

        $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ])->assertOk();

        // Both rows for alice are gone (the new regenerated session
        // is not 'alice-device-1' / 'alice-device-2', so the
        // `id != $current` clause matches both).
        $this->assertDatabaseMissing('sessions', ['id' => 'alice-device-1']);
        $this->assertDatabaseMissing('sessions', ['id' => 'alice-device-2']);
        // Bob's session is untouched.
        $this->assertDatabaseHas('sessions', ['id' => 'bob-device-1']);
    }

    public function test_reset_password_preserves_current_session_row(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'old-password',
        ]);
        $raw = $this->seedToken('alice@example.com');

        // Seed an "unrelated user_id NULL" session — Laravel writes one
        // of these for guest visitors. The reset must NOT touch rows
        // with a different user_id, even if user_id is NULL.
        $this->seedSessionRow('guest-session', null);

        $this->postJson('/auth/reset-password', [
            'email' => 'alice@example.com',
            'token' => $raw,
            'password' => 'new-password-456',
            'password_confirmation' => 'new-password-456',
        ])->assertOk();

        $this->assertDatabaseHas('sessions', ['id' => 'guest-session']);
    }

    /**
     * Insert a synthetic row into the `sessions` table so the
     * controller's `DB::table('sessions')->where(...)` query has
     * something to match against. Tests run with `SESSION_DRIVER=array`,
     * so Laravel itself never writes to this table — every row in it
     * during a test was placed there by the test.
     */
    private function seedSessionRow(string $id, ?int $userId): void
    {
        DB::table('sessions')->insert([
            'id' => $id,
            'user_id' => $userId,
            'ip_address' => '127.0.0.1',
            'user_agent' => 'phpunit',
            'payload' => base64_encode(serialize([])),
            'last_activity' => now()->getTimestamp(),
        ]);
    }
}
