<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Notifications\LoginOtpNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

/**
 * Tests for the email-OTP login flow (Two-Factor Auth Phase B).
 *
 * Three endpoints under test:
 *   - `POST /auth/login` — gates on `email_otp_enabled`. Without the
 *     flag, returns the normal `{ data: User }` body and establishes
 *     a session. With the flag, returns
 *     `{ next: 'email_otp_required', email }` and does NOT establish a
 *     session.
 *   - `POST /auth/login/otp-verify` — consumes a code, establishes the
 *     session.
 *   - `POST /user/me/email-otp/{enable|disable}` — auth+verified-gated
 *     toggle. Disable also burns any outstanding token row.
 *
 * Hard invariants verified by these tests:
 *   - Code is hashed at rest (the row's `code` column never matches
 *     the raw 6-digit value).
 *   - Code expires after 10 minutes (`EmailOtpService::EXPIRY_MINUTES`).
 *   - Code is single-use — verified once consumes the row.
 *   - Wrong code does NOT consume the row (the user can retry until
 *     expiry).
 *   - Anti-enumeration: every failure path on `/auth/login/otp-verify`
 *     returns the same 422 with the same `code` field message.
 *   - Disable wipes any outstanding row for the user.
 */
class EmailOtpTest extends TestCase
{
    use RefreshDatabase;

    /**
     * The OTP-resend route is throttled at 1/min per IP. The Laravel
     * test client uses 127.0.0.1 for every request, so consecutive
     * tests would share one bucket and the second test's first call
     * would be 429. Clear the limiter between tests so each starts
     * with a fresh window.
     */
    protected function setUp(): void
    {
        parent::setUp();
        RateLimiter::clear('127.0.0.1');
        // Laravel's throttle middleware also keys by user-id once
        // authenticated, but on the public OTP routes the key is the
        // IP only. Clearing 127.0.0.1 covers every public auth route.
    }

    public function test_login_without_otp_enabled_unchanged(): void
    {
        Notification::fake();

        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'correct-password',
            'email_otp_enabled' => false,
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => ['id', 'username', 'email', 'email_otp_enabled'],
        ]);
        $this->assertAuthenticatedAs($user);
        Notification::assertNothingSent();
        $this->assertDatabaseMissing('email_otp_tokens', ['email' => 'alice@example.com']);
    }

    public function test_login_with_otp_enabled_issues_code_and_no_session(): void
    {
        Notification::fake();

        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'correct-password',
            'email_otp_enabled' => true,
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJson(['next' => 'email_otp_required']);
        // Email is masked: `a•••e@example.com`.
        $this->assertNotEquals('alice@example.com', $response->json('email'));
        $this->assertStringContainsString('@example.com', (string) $response->json('email'));
        $this->assertGuest();

        $this->assertDatabaseHas('email_otp_tokens', ['email' => 'alice@example.com']);
        // Hashed at rest — never the raw 6-digit code. Bcrypt hashes
        // are 60 chars and start with `$2y$` (or `$2b$`); the raw OTP
        // would be exactly 6 digits.
        $row = DB::table('email_otp_tokens')->where('email', 'alice@example.com')->first();
        $this->assertNotNull($row);
        $this->assertGreaterThan(20, strlen((string) $row->code));
        $this->assertDoesNotMatchRegularExpression('/^\d{6}$/', (string) $row->code);

        Notification::assertSentTo($user, LoginOtpNotification::class);
    }

    public function test_otp_verify_correct_code_logs_user_in(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $rawCode = $this->seedOutstandingCode('alice@example.com');

        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.id', $user->id);
        $this->assertAuthenticatedAs($user);
        // Single-use: row deleted on success.
        $this->assertDatabaseMissing('email_otp_tokens', ['email' => 'alice@example.com']);
    }

    public function test_otp_verify_wrong_code_returns_422_and_keeps_row(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $this->seedOutstandingCode('alice@example.com');

        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => '000000',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
        // Token row preserved — the user can retry until the window expires.
        $this->assertDatabaseHas('email_otp_tokens', ['email' => 'alice@example.com']);
    }

    public function test_otp_verify_expired_code_returns_422_and_burns_row(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $rawCode = $this->seedOutstandingCode(
            'alice@example.com',
            Carbon::now()->subMinutes(11),
        );

        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
        // Expired row deleted so an attacker can't keep probing it.
        $this->assertDatabaseMissing('email_otp_tokens', ['email' => 'alice@example.com']);
    }

    public function test_otp_verify_unknown_email_collapses_to_same_422(): void
    {
        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'nobody@example.com',
            'code' => '123456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
    }

    public function test_otp_verify_is_single_use(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $rawCode = $this->seedOutstandingCode('alice@example.com');

        // First use → succeeds.
        $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ])->assertOk();

        // Second use → 422.
        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ]);
        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
    }

    public function test_otp_verify_validates_6_digit_code_format(): void
    {
        User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $response = $this->postJson('/auth/login/otp-verify', [
            'email' => 'alice@example.com',
            'code' => 'abc',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
    }

    public function test_enable_email_otp_sets_flag(): void
    {
        $user = User::factory()->create(['email_otp_enabled' => false]);

        $response = $this->actingAs($user)->postJson('/user/me/email-otp/enable');

        $response->assertOk();
        $response->assertJsonPath('data.email_otp_enabled', true);
        $this->assertTrue((bool) $user->fresh()->email_otp_enabled);
    }

    public function test_enable_email_otp_requires_verified_email(): void
    {
        $user = User::factory()->unverified()->create([
            'email_otp_enabled' => false,
        ]);

        // The `verified` middleware runs first → 403 before our
        // controller logic gets a chance to surface the 422.
        $this->actingAs($user)->postJson('/user/me/email-otp/enable')->assertStatus(403);
        $this->assertFalse((bool) $user->fresh()->email_otp_enabled);
    }

    public function test_disable_email_otp_clears_flag_and_burns_outstanding_token(): void
    {
        $user = User::factory()->create(['email_otp_enabled' => true]);
        $this->seedOutstandingCode($user->email);

        $response = $this->actingAs($user)->postJson('/user/me/email-otp/disable');

        $response->assertOk();
        $response->assertJsonPath('data.email_otp_enabled', false);
        $this->assertFalse((bool) $user->fresh()->email_otp_enabled);
        $this->assertDatabaseMissing('email_otp_tokens', ['email' => $user->email]);
    }

    public function test_otp_resend_always_returns_204(): void
    {
        Notification::fake();

        // Real user with OTP enabled — should issue.
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $response = $this->postJson('/auth/login/otp-resend', [
            'email' => 'alice@example.com',
        ]);
        $response->assertStatus(204);
        Notification::assertSentTo($user, LoginOtpNotification::class);
    }

    public function test_otp_resend_unknown_email_returns_204(): void
    {
        Notification::fake();

        $this->postJson('/auth/login/otp-resend', [
            'email' => 'nobody@example.com',
        ])->assertStatus(204);

        Notification::assertNothingSent();
    }

    public function test_otp_resend_otp_disabled_user_returns_204_without_email(): void
    {
        Notification::fake();

        $user = User::factory()->create([
            'email' => 'bob@example.com',
            'email_otp_enabled' => false,
        ]);

        $this->postJson('/auth/login/otp-resend', [
            'email' => 'bob@example.com',
        ])->assertStatus(204);

        Notification::assertNotSentTo($user, LoginOtpNotification::class);
    }

    public function test_otp_resend_throttled_to_one_per_minute(): void
    {
        Notification::fake();

        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'email_otp_enabled' => true,
        ]);

        $this->postJson('/auth/login/otp-resend', [
            'email' => 'alice@example.com',
        ])->assertStatus(204);

        // Second within the same window → 429. Confirms the
        // `throttle:1,1` middleware on the route is wired up; the UX
        // promise on the resend button matches the server-side cap.
        $this->postJson('/auth/login/otp-resend', [
            'email' => 'alice@example.com',
        ])->assertStatus(429);
    }

    /**
     * Seed a row in `email_otp_tokens` for `$email` using a fresh
     * 6-digit code, returning the raw value so the test can submit it.
     */
    private function seedOutstandingCode(string $email, ?Carbon $createdAt = null): string
    {
        $raw = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        DB::table('email_otp_tokens')->updateOrInsert(
            ['email' => $email],
            [
                'email' => $email,
                'code' => \Illuminate\Support\Facades\Hash::make($raw),
                'created_at' => $createdAt ?? Carbon::now(),
            ],
        );

        return $raw;
    }
}
