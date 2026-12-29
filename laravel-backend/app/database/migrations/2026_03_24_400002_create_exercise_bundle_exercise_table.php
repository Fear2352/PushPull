<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('exercise_bundle_exercise', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->foreignId('exercise_bundle_commit_id')->constrained('exercise_bundle_commits')->cascadeOnDelete();
            $table->foreignId('exercise_id')->constrained('exercises')->restrictOnDelete();
            $table->timestamps();

            // UUID is unique within a commit, not globally — the same UUID appears
            // across multiple commits to track item identity in the DAG.
            $table->unique(['exercise_bundle_commit_id', 'uuid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('exercise_bundle_exercise');
    }
};
