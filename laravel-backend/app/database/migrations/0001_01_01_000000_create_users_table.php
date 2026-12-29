<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->string('username')->unique();
            $table->string('email')->unique();
            $table->timestamp('email_verified_at')->nullable();
            // Moment the user accepted the Terms of Service. Write-once
            // audit column set on `POST /auth/register` via the `accepted`
            // rule + controller (UI Polish Phase 4.2, 2026-04-19). Never
            // reset — a material T&C change should introduce a new
            // `terms_accepted_at_v2` column rather than overwrite this one.
            $table->timestamp('terms_accepted_at')->nullable();
            // Free-text user description shown on the public profile and editable
            // from /settings/profile. Validation enforces a 500-char ceiling at
            // the request layer (UpdateProfileRequest); the column itself is
            // `text` so future expansion does not require another migration.
            // Plain text only — frontend renders via React JSX escaping.
            $table->text('bio')->nullable();
            $table->string('password');
            // Email-OTP opt-in. When `true`, every login emits a 6-digit
            // single-use code via `LoginOtpNotification`; the session
            // is NOT established until the user submits the code via
            // `POST /auth/login/otp-verify`. Default `false` — every
            // existing account is opted out at rest. Two-Factor Auth
            // Phase B, 2026-04-25.
            $table->boolean('email_otp_enabled')->default(false);
            // TOTP-2FA columns. `two_factor_secret` is encrypted at rest
            // via `'two_factor_secret' => 'encrypted'` in the User model
            // $casts. The column is nullable: NULL = TOTP not in setup;
            // NON-NULL + `two_factor_confirmed_at` NULL = setup started
            // but unconfirmed (an authenticator code has not yet been
            // submitted). Both NON-NULL = TOTP enabled and the login
            // flow MUST gate on `POST /auth/login/2fa-verify`. The
            // text type leaves room for the encrypted ciphertext (raw
            // base32 secret is ~16 chars; encryptString output is much
            // longer). Two-Factor Auth Phase C, 2026-04-25.
            $table->text('two_factor_secret')->nullable();
            $table->timestamp('two_factor_confirmed_at')->nullable();
            $table->timestamps();
        });

        Schema::create('password_reset_tokens', function (Blueprint $table) {
            $table->string('email')->primary();
            $table->string('token');
            $table->timestamp('created_at')->nullable();
        });

        // Email-OTP login codes. One row per user-with-an-outstanding-code.
        // Mirrors the `password_reset_tokens` shape on purpose: same
        // hashed-in-DB / raw-in-transit pattern, same one-row-per-email
        // primary-key constraint (issuing a new code overwrites the old).
        // The current row is deleted on successful verify (single-use)
        // OR on expiry (10 min — see `EmailOtpService::EXPIRY_MINUTES`).
        Schema::create('email_otp_tokens', function (Blueprint $table) {
            $table->string('email')->primary();
            $table->string('code');
            $table->timestamp('created_at')->nullable();
        });

        // TOTP recovery codes. 8 codes per user generated at the moment
        // the user confirms TOTP setup; each is `Hash::make($raw)` and
        // the raw is shown to the user ONCE. Single-use via the
        // `used_at` timestamp (set at consume time; the row is kept
        // for the audit trail rather than deleted). `cascadeOnDelete`
        // on `user_id` so account deletion clears the rows for free.
        // Two-Factor Auth Phase C, 2026-04-25.
        Schema::create('two_factor_recovery_codes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('code');
            $table->timestamp('used_at')->nullable();
            $table->timestamps();

            $table->index('user_id');
        });

        Schema::create('sessions', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->foreignId('user_id')->nullable()->index();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->longText('payload');
            $table->integer('last_activity')->index();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('two_factor_recovery_codes');
        Schema::dropIfExists('users');
        Schema::dropIfExists('password_reset_tokens');
        Schema::dropIfExists('email_otp_tokens');
        Schema::dropIfExists('sessions');
    }
};
