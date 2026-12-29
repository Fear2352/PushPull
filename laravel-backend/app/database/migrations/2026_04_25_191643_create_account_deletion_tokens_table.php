<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * `account_deletion_tokens` mirrors `password_reset_tokens` (the stock
 * Laravel password-broker schema) — a `{email, token (hashed),
 * created_at}` row keyed by email. One in-flight token per email; a
 * second `delete-request` overwrites the first via `updateOrInsert` so
 * only the most recent token validates.
 *
 * The DB stores `Hash::make(rawToken)`; the email carries the raw
 * token. `DeleteAccountController::confirm` reads the row by email and
 * verifies via `Hash::check` in constant time, then enforces the 30-min
 * TTL (deliberately tighter than password-reset's 60-min window since
 * account deletion is a more destructive action).
 *
 * Tokens are single-use: the row is deleted on consume (success OR
 * expiry) so a lurker cannot keep probing it.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('account_deletion_tokens', function (Blueprint $table) {
            $table->string('email')->primary();
            $table->string('token');
            $table->timestamp('created_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('account_deletion_tokens');
    }
};
