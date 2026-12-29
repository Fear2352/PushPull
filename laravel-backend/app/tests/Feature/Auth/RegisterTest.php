<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Tests for `POST /auth/register`.
 *
 * Verifies the happy path (user created, password hashed, session set,
 * 201 response with UserResource), the validation rules (taken username,
 * taken email, weak password, mismatched confirmation), the T&C
 * checkbox rule added in UI Polish Phase 4.2, and the response shape
 * including `email_verified_at: null` for newly registered users.
 */
class RegisterTest extends TestCase
{
    use RefreshDatabase;

    public function test_user_can_register_with_valid_data(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.username', 'newuser');
        $response->assertJsonPath('data.email', 'new@example.com');
        $response->assertJsonPath('data.email_verified_at', null);
        $response->assertJsonStructure([
            'data' => ['id', 'username', 'email', 'email_verified_at', 'bio', 'created_at'],
        ]);
    }

    public function test_password_is_hashed_in_database(): void
    {
        $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ])->assertStatus(201);

        $user = User::where('email', 'new@example.com')->first();
        $this->assertNotNull($user);
        $this->assertNotSame('secret-password', $user->password);
        $this->assertTrue(Hash::check('secret-password', $user->password));
    }

    public function test_register_calls_auth_login_and_user_is_authenticated(): void
    {
        $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ])->assertStatus(201);

        // The controller calls Auth::login($user). Verify via the auth
        // facade directly rather than a follow-up HTTP call (session
        // continuity across `postJson`/`getJson` is finicky in tests).
        $this->assertAuthenticated();
        $this->assertSame('newuser', auth()->user()->username);
    }

    public function test_taken_username_is_rejected(): void
    {
        User::factory()->create(['username' => 'taken']);

        $response = $this->postJson('/auth/register', [
            'username' => 'taken',
            'email' => 'fresh@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['username']);
    }

    public function test_taken_email_is_rejected(): void
    {
        User::factory()->create(['email' => 'taken@example.com']);

        $response = $this->postJson('/auth/register', [
            'username' => 'fresh',
            'email' => 'taken@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_weak_password_is_rejected(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'short',
            'password_confirmation' => 'short',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_mismatched_confirmation_is_rejected(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'different-password',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
    }

    public function test_invalid_email_format_is_rejected(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'not-an-email',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_missing_required_fields_returns_validation_errors(): void
    {
        $response = $this->postJson('/auth/register', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['username', 'email', 'password', 'terms_accepted']);
    }

    public function test_missing_terms_accepted_is_rejected(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['terms_accepted']);
        $this->assertDatabaseMissing('users', ['email' => 'new@example.com']);
    }

    public function test_explicitly_false_terms_accepted_is_rejected(): void
    {
        $response = $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => false,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['terms_accepted']);
    }

    public function test_terms_accepted_at_timestamp_is_written_on_successful_registration(): void
    {
        // Postgres TIMESTAMP has second precision on this schema, so
        // sub-second wobble between `now()` before the request and the
        // column value can produce a false-negative comparison.
        // Truncating to the second removes that noise.
        $before = now()->startOfSecond();

        $this->postJson('/auth/register', [
            'username' => 'newuser',
            'email' => 'new@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => true,
        ])->assertStatus(201);

        $user = User::where('email', 'new@example.com')->first();
        $this->assertNotNull($user->terms_accepted_at);
        // Laravel's `accepted` rule records the moment the checkbox
        // was submitted — not the raw boolean — and the column is an
        // append-only audit trail, not a mirror of the form field.
        $this->assertTrue($user->terms_accepted_at->greaterThanOrEqualTo($before));
        $this->assertTrue($user->terms_accepted_at->lessThanOrEqualTo(now()->addSecond()));
    }

    /**
     * Laravel's `accepted` rule treats each of `true`, `"true"`, `1`,
     * `"1"`, `"on"`, and `"yes"` as a pass. Pin that so any future
     * swap for a custom rule is a deliberate break, not silent drift.
     */
    #[DataProvider('acceptedTruthyProvider')]
    public function test_accepted_rule_accepts_common_truthy_values(mixed $value): void
    {
        $this->postJson('/auth/register', [
            'username' => 'newuser_'.md5((string) microtime(true).(string) $value).'_',
            'email' => 'new_'.md5((string) microtime(true).(string) $value).'_@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'terms_accepted' => $value,
        ])->assertStatus(201);
    }

    public static function acceptedTruthyProvider(): array
    {
        return [
            'boolean true' => [true],
            'string true' => ['true'],
            'integer 1' => [1],
            'string 1' => ['1'],
            'string on' => ['on'],
            'string yes' => ['yes'],
        ];
    }
}
