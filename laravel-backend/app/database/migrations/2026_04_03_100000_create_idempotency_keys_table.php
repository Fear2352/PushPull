<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('idempotency_keys', function (Blueprint $table) {
            $table->string('key', 64);
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->smallInteger('status_code');
            $table->jsonb('response_body')->nullable();
            $table->timestamp('created_at');

            $table->primary(['key', 'user_id']);
            $table->index('created_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('idempotency_keys');
    }
};
