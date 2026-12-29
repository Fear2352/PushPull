<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('program_day_items', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->foreignId('program_day_id')->constrained('program_days')->cascadeOnDelete();
            $table->foreignId('workout_commit_id')->constrained('workout_commits')->restrictOnDelete();
            $table->jsonb('workout_modifier_json')->nullable();
            $table->timestamps();

            // UUID is unique within a day, not globally — the same UUID appears
            // across multiple commits to track item identity in the DAG.
            $table->unique(['program_day_id', 'uuid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('program_day_items');
    }
};
