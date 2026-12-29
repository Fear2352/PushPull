<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Notifications\ResetPasswordNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

/**
 * Tests for `POST /auth/forgot-password`.
 *
 * Anti-enumeration is the load-bearing invariant here: the endpoint must
 * return 204 regardless of whether the email exists, must dispatch the
 * notification only for real users, and must not leak user existence
 * via the response body, headers, or status code.
 */
class ForgotPasswordTest extends TestCase
{
    use RefreshDatabase;

    public function test_request_for_existing_email_returns_204_and_dispatches_notification(): void
    {
        Notification::fake();
        $user = User::factory()->create(['email' => 'alice@example.com']);

        $response = $this->postJson('/auth/forgot-password', [
            'email' => 'alice@example.com',
        ]);

        $response->assertNoContent();
        Notification::assertSentTo($user, ResetPasswordNotification::class);
        $this->assertDatabaseHas('password_reset_tokens', ['email' => 'alice@example.com']);
    }

    public function test_request_for_unknown_email_returns_204_and_dispatches_no_notification(): void
    {
        Notification::fake();

        $response = $this->postJson('/auth/forgot-password', [
            'email' => 'ghost@example.com',
        ]);

        $response->assertNoContent();
        Notification::assertNothingSent();
        $this->assertDatabaseMissing('password_reset_tokens', ['email' => 'ghost@example.com']);
    }

    public function test_unknown_and_existing_email_produce_identical_response_surface(): void
    {
        Notification::fake();
        User::factory()->create(['email' => 'alice@example.com']);

        $hit = $this->postJson('/auth/forgot-password', ['email' => 'alice@example.com']);
        $miss = $this->postJson('/auth/forgot-password', ['email' => 'ghost@example.com']);

        // Both must be indistinguishable at the HTTP layer — no timing
        // test here (unstable in CI), but the shape is the contract.
        $this->assertSame($hit->getStatusCode(), $miss->getStatusCode());
        $this->assertSame($hit->getContent(), $miss->getContent());
    }

    public function test_token_is_hashed_in_database(): void
    {
        Notification::fake();
        User::factory()->create(['email' => 'alice@example.com']);

        $this->postJson('/auth/forgot-password', ['email' => 'alice@example.com'])
            ->assertNoContent();

        $row = DB::table('password_reset_tokens')->where('email', 'alice@example.com')->first();
        $this->assertNotNull($row);
        // Hash::make of a 64-char random string produces a bcrypt-style
        // digest (`$2y$...`). A raw token would not match the bcrypt
        // prefix regex.
        $this->assertStringStartsWith('$2', $row->token);
    }

    public function test_repeated_request_overwrites_previous_token(): void
    {
        Notification::fake();
        User::factory()->create(['email' => 'alice@example.com']);

        $this->postJson('/auth/forgot-password', ['email' => 'alice@example.com']);
        $first = DB::table('password_reset_tokens')->where('email', 'alice@example.com')->first();

        // Pause so created_at changes in a way observable at second-
        // granularity (the stock table uses `timestamp without tz`).
        sleep(1);

        $this->postJson('/auth/forgot-password', ['email' => 'alice@example.com']);
        $second = DB::table('password_reset_tokens')->where('email', 'alice@example.com')->first();

        $this->assertNotNull($first);
        $this->assertNotNull($second);
        $this->assertNotSame($first->token, $second->token);
        // Single row per email (upsert semantics mirror Laravel's stock broker).
        $this->assertSame(
            1,
            DB::table('password_reset_tokens')->where('email', 'alice@example.com')->count()
        );
    }

    public function test_missing_email_returns_422(): void
    {
        $response = $this->postJson('/auth/forgot-password', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_malformed_email_returns_422(): void
    {
        $response = $this->postJson('/auth/forgot-password', ['email' => 'not-an-email']);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['email']);
    }

    public function test_notification_is_invoked_with_raw_token(): void
    {
        // Capture the raw token by using the real sendPasswordResetNotification
        // path — Notification::fake() collects the sent notification instance,
        // which exposes its public readonly token. We then assert Hash::check
        // matches the DB row, proving the mailed value is the raw token and
        // the DB value is its hash.
        Notification::fake();
        $user = User::factory()->create(['email' => 'alice@example.com']);

        $this->postJson('/auth/forgot-password', ['email' => 'alice@example.com'])
            ->assertNoContent();

        $captured = null;
        Notification::assertSentTo(
            $user,
            ResetPasswordNotification::class,
            function (ResetPasswordNotification $notification) use (&$captured) {
                $captured = $notification->token;

                return true;
            }
        );

        $this->assertNotNull($captured);
        $this->assertSame(64, strlen($captured));

        $row = DB::table('password_reset_tokens')->where('email', 'alice@example.com')->first();
        $this->assertTrue(Hash::check($captured, $row->token));
    }
}
