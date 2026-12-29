<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workout_exercise_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workout_log_id')->constrained('workout_logs')->cascadeOnDelete();
            // UUID traces back to workout_block_exercise.uuid. Not a DB-level FK because
            // workout_block_exercise.uuid is composite-unique (workout_block_id, uuid), not
            // globally unique. SET NULL behavior is app-level when workout is deleted.
            $table->uuid('workout_block_exercise_uuid')->nullable();
            $table->foreignId('exercise_id')->constrained('exercises')->restrictOnDelete();
            $table->integer('order_index');
            $table->integer('set_index');
            $table->integer('reps');
            $table->decimal('weight');
            $table->integer('rir')->nullable();
            $table->timestamps();

            $table->index('workout_log_id');
            $table->index('exercise_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workout_exercise_logs');
    }
};
