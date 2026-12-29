<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workout_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('workout_commit_id')->nullable()->constrained('workout_commits')->nullOnDelete();
            $table->foreignId('user_active_program_id')->nullable()->constrained('user_active_programs')->nullOnDelete();
            $table->timestamp('performed_at');
            $table->text('notes')->nullable();
            $table->integer('rpe')->nullable();
            // Per-user log index — URL-facing identifier (Phase A, log_user_index.md).
            // Populated at insert-time by WorkoutLog::creating; the global `id`
            // remains the primary key + FK target. Unsigned because it's always >= 1.
            $table->unsignedInteger('user_log_index');
            $table->timestamps();

            $table->index(['user_id', 'performed_at']);
            $table->unique(['user_id', 'user_log_index']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workout_logs');
    }
};
