<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workout_blocks', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->foreignId('workout_commit_id')->constrained('workout_commits')->cascadeOnDelete();
            $table->foreignId('parent_block_id')->nullable()->constrained('workout_blocks')->cascadeOnDelete();
            $table->integer('order_index');
            $table->foreignId('block_type_id')->constrained('block_types')->restrictOnDelete();
            $table->integer('sets')->default(1);
            $table->integer('rest_after_round_seconds');
            $table->timestamps();

            // UUID is unique within a commit, not globally — the same UUID appears
            // across multiple commits to track block identity in the DAG.
            $table->unique(['workout_commit_id', 'uuid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workout_blocks');
    }
};
