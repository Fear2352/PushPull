<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Services\Auth\TotpService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use PragmaRX\Google2FALaravel\Google2FA;
use Tests\TestCase;

/**
 * Tests for the TOTP login flow + setup endpoints (Two-Factor Auth Phase C).
 *
 * Endpoints under test:
 *   - `POST /user/me/2fa/setup-start` — auth+verified.
 *   - `POST /user/me/2fa/setup-confirm` — auth+verified.
 *   - `POST /user/me/2fa/disable` — auth+verified, password-gated.
 *   - `POST /user/me/2fa/regenerate-recovery-codes` — auth+verified, password-gated.
 *   - `POST /auth/login` — gates on `two_factor_confirmed_at != NULL`.
 *   - `POST /auth/login/2fa-verify` — consumes a TOTP or recovery code.
 *
 * Hard invariants verified by these tests:
 *   - TOTP secret encrypted at rest (the column ciphertext never equals
 *     the plaintext base32 secret).
 *   - Recovery codes hashed at rest; raw codes returned ONCE on
 *     setup-confirm + regenerate.
 *   - Recovery codes single-use (`used_at` filter excludes consumed rows).
 *   - Anti-enumeration: every failure on `2fa-verify` collapses to the
 *     same 422 with field `code`.
 *   - DB cascade on `user_id` wipes recovery codes on user deletion.
 */
class TotpTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // `progressive:auth` rate limiter is keyed by IP; clear it
        // between tests so consecutive `/auth/login*` calls don't
        // share a 5/min bucket.
        RateLimiter::clear('127.0.0.1');
    }

    // ────────────────────────────────────────────────────────────
    // Setup endpoints
    // ────────────────────────────────────────────────────────────

    public function test_setup_start_returns_secret_and_qr_url(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->postJson('/user/me/2fa/setup-start');

        $response->assertOk();
        $response->assertJsonStructure(['secret', 'qr_code_url']);
        $secret = (string) $response->json('secret');
        $qrUrl = (string) $response->json('qr_code_url');

        $this->assertNotEmpty($secret);
        $this->assertStringStartsWith('otpauth://totp/Push-Pull:', $qrUrl);
        $this->assertStringContainsString('secret='.$secret, $qrUrl);

        // `two_factor_secret` cast to encrypted: the model attribute
        // round-trips to plaintext, but the raw DB column does NOT
        // equal the plaintext (it's the ciphertext).
        $fresh = $user->fresh();
        $this->assertSame($secret, $fresh->two_factor_secret);
        $rawCol = (string) DB::table('users')->where('id', $user->id)->value('two_factor_secret');
        $this->assertNotSame($secret, $rawCol);
        $this->assertGreaterThan(strlen($secret), strlen($rawCol));

        // Setup-start does NOT yet enable 2FA.
        $this->assertNull($fresh->two_factor_confirmed_at);
        $this->assertSame(0, DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->count());
    }

    public function test_setup_start_rejects_when_already_confirmed(): void
    {
        $user = User::factory()->create([
            'two_factor_secret' => 'EXISTINGSECRET',
            'two_factor_confirmed_at' => now(),
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/setup-start');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['two_factor']);
        // Secret untouched.
        $this->assertSame('EXISTINGSECRET', $user->fresh()->two_factor_secret);
    }

    public function test_setup_confirm_with_right_code_enables_and_returns_recovery_codes(): void
    {
        /** @var Google2FA $g2fa */
        $g2fa = app(Google2FA::class);
        $secret = $g2fa->generateSecretKey();

        $user = User::factory()->create([
            'two_factor_secret' => $secret,
            'two_factor_confirmed_at' => null,
        ]);

        $code = $g2fa->getCurrentOtp($secret);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/setup-confirm', [
            'code' => $code,
        ]);

        $response->assertOk();
        $response->assertJsonStructure(['recovery_codes']);
        $codes = $response->json('recovery_codes');
        $this->assertIsArray($codes);
        $this->assertCount(8, $codes);
        // Each code is a 10-char alphanumeric string.
        foreach ($codes as $rc) {
            $this->assertMatchesRegularExpression('/^[A-Za-z0-9]{10}$/', (string) $rc);
        }

        $fresh = $user->fresh();
        $this->assertNotNull($fresh->two_factor_confirmed_at);

        // Recovery codes hashed at rest.
        $rows = DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->get();
        $this->assertCount(8, $rows);
        foreach ($rows as $row) {
            // Bcrypt prefix.
            $this->assertStringStartsWith('$2', (string) $row->code);
            $this->assertNull($row->used_at);
        }
        // Spot-check: the first raw code matches its row via Hash::check.
        $matched = false;
        foreach ($rows as $row) {
            if (Hash::check($codes[0], $row->code)) {
                $matched = true;
                break;
            }
        }
        $this->assertTrue($matched);
    }

    public function test_setup_confirm_with_wrong_code_returns_422_and_does_not_enable(): void
    {
        /** @var Google2FA $g2fa */
        $g2fa = app(Google2FA::class);
        $secret = $g2fa->generateSecretKey();

        $user = User::factory()->create([
            'two_factor_secret' => $secret,
            'two_factor_confirmed_at' => null,
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/setup-confirm', [
            'code' => '000000',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);

        $fresh = $user->fresh();
        $this->assertNull($fresh->two_factor_confirmed_at);
        $this->assertSame(0, DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->count());
    }

    // ────────────────────────────────────────────────────────────
    // Login flow + verify
    // ────────────────────────────────────────────────────────────

    public function test_login_with_totp_enabled_returns_totp_required_no_session(): void
    {
        /** @var Google2FA $g2fa */
        $g2fa = app(Google2FA::class);
        $secret = $g2fa->generateSecretKey();

        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'password' => 'correct-password',
            'two_factor_secret' => $secret,
            'two_factor_confirmed_at' => now(),
        ]);

        $response = $this->postJson('/auth/login', [
            'email' => 'alice@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $response->assertJson(['next' => 'totp_required']);
        // Email is masked, not echoed verbatim.
        $this->assertNotEquals('alice@example.com', $response->json('email'));
        $this->assertGuest();
        $this->assertSame($user->id, User::where('email', 'alice@example.com')->first()->id);
    }

    public function test_2fa_verify_with_correct_totp_logs_user_in(): void
    {
        /** @var Google2FA $g2fa */
        $g2fa = app(Google2FA::class);
        $secret = $g2fa->generateSecretKey();

        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'two_factor_secret' => $secret,
            'two_factor_confirmed_at' => now(),
        ]);

        $code = $g2fa->getCurrentOtp($secret);

        $response = $this->postJson('/auth/login/2fa-verify', [
            'email' => 'alice@example.com',
            'code' => $code,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.id', $user->id);
        $this->assertAuthenticatedAs($user);
    }

    public function test_2fa_verify_with_wrong_code_returns_422(): void
    {
        /** @var Google2FA $g2fa */
        $g2fa = app(Google2FA::class);
        $secret = $g2fa->generateSecretKey();

        User::factory()->create([
            'email' => 'alice@example.com',
            'two_factor_secret' => $secret,
            'two_factor_confirmed_at' => now(),
        ]);

        $response = $this->postJson('/auth/login/2fa-verify', [
            'email' => 'alice@example.com',
            'code' => '000000',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
    }

    public function test_2fa_verify_with_recovery_code_logs_in_and_consumes_code(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'two_factor_secret' => 'IRRELEVANTSECRET',
            'two_factor_confirmed_at' => now(),
        ]);

        $rawCode = $this->seedRecoveryCode($user);

        $response = $this->postJson('/auth/login/2fa-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.id', $user->id);
        $this->assertAuthenticatedAs($user);

        // Single-use: the row's `used_at` is now set.
        $row = DB::table('two_factor_recovery_codes')
            ->where('user_id', $user->id)
            ->first();
        $this->assertNotNull($row->used_at);
    }

    public function test_2fa_verify_with_already_used_recovery_code_returns_422(): void
    {
        $user = User::factory()->create([
            'email' => 'alice@example.com',
            'two_factor_secret' => 'IRRELEVANTSECRET',
            'two_factor_confirmed_at' => now(),
        ]);

        $rawCode = $this->seedRecoveryCode($user, used: true);

        $response = $this->postJson('/auth/login/2fa-verify', [
            'email' => 'alice@example.com',
            'code' => $rawCode,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
    }

    public function test_2fa_verify_with_unknown_email_collapses_to_same_422(): void
    {
        $response = $this->postJson('/auth/login/2fa-verify', [
            'email' => 'nobody@example.com',
            'code' => '123456',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['code']);
        $this->assertGuest();
    }

    // ────────────────────────────────────────────────────────────
    // Disable + regenerate
    // ────────────────────────────────────────────────────────────

    public function test_disable_with_correct_password_wipes_secret_and_codes(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
            'two_factor_secret' => 'EXISTINGSECRET',
            'two_factor_confirmed_at' => now(),
        ]);
        $this->seedRecoveryCode($user);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/disable', [
            'password' => 'correct-password',
        ]);

        $response->assertOk();

        $fresh = $user->fresh();
        $this->assertNull($fresh->two_factor_secret);
        $this->assertNull($fresh->two_factor_confirmed_at);
        $this->assertSame(0, DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->count());
    }

    public function test_disable_with_wrong_password_keeps_2fa_enabled(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
            'two_factor_secret' => 'EXISTINGSECRET',
            'two_factor_confirmed_at' => now(),
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/disable', [
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);

        $fresh = $user->fresh();
        $this->assertSame('EXISTINGSECRET', $fresh->two_factor_secret);
        $this->assertNotNull($fresh->two_factor_confirmed_at);
    }

    public function test_regenerate_recovery_codes_replaces_existing_set(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
            'two_factor_secret' => 'EXISTINGSECRET',
            'two_factor_confirmed_at' => now(),
        ]);
        $oldCode = $this->seedRecoveryCode($user);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/regenerate-recovery-codes', [
            'password' => 'correct-password',
        ]);

        $response->assertOk();
        $codes = $response->json('recovery_codes');
        $this->assertCount(8, $codes);

        // Old code no longer exists in the table — wipe-and-replace.
        $rows = DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->get();
        $this->assertCount(8, $rows);
        foreach ($rows as $row) {
            $this->assertFalse(Hash::check($oldCode, $row->code));
        }
    }

    public function test_regenerate_when_2fa_not_enabled_returns_422(): void
    {
        $user = User::factory()->create([
            'password' => 'correct-password',
            'two_factor_secret' => null,
            'two_factor_confirmed_at' => null,
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/2fa/regenerate-recovery-codes', [
            'password' => 'correct-password',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['two_factor']);
    }

    // ────────────────────────────────────────────────────────────
    // DB cascade
    // ────────────────────────────────────────────────────────────

    public function test_user_deletion_cascade_wipes_recovery_codes(): void
    {
        $user = User::factory()->create([
            'two_factor_secret' => 'EXISTINGSECRET',
            'two_factor_confirmed_at' => now(),
        ]);
        $this->seedRecoveryCode($user);
        $this->assertSame(1, DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->count());

        $userId = $user->id;
        $user->forceDelete();

        $this->assertSame(0, DB::table('two_factor_recovery_codes')->where('user_id', $userId)->count());
    }

    /**
     * Drop a single recovery-code row for `$user` and return the raw
     * code so a test can submit it. `$used` flips the row's `used_at`
     * so the consumed-code path can be exercised without going through
     * the full happy-path first.
     */
    private function seedRecoveryCode(User $user, bool $used = false): string
    {
        $raw = Str::random(10);
        DB::table('two_factor_recovery_codes')->insert([
            'user_id' => $user->id,
            'code' => Hash::make($raw),
            'used_at' => $used ? now() : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $raw;
    }
}
