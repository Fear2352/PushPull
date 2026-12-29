<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workout_block_exercise', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->foreignId('workout_block_id')->constrained('workout_blocks')->cascadeOnDelete();
            $table->foreignId('exercise_id')->constrained('exercises')->restrictOnDelete();
            $table->integer('order_index');
            $table->integer('target_rep_range_min');
            $table->integer('target_rep_range_max');
            $table->timestamps();

            // UUID is unique within a block, not globally — the same UUID appears
            // across multiple commits to track exercise slot identity in the DAG.
            $table->unique(['workout_block_id', 'uuid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workout_block_exercise');
    }
};
