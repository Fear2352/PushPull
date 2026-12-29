<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('program_days', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->foreignId('program_commit_id')->constrained('program_commits')->cascadeOnDelete();
            $table->integer('day_index');
            $table->boolean('is_rest_day');
            $table->timestamps();

            // UUID is unique within a commit, not globally — the same UUID appears
            // across multiple commits to track day identity in the DAG.
            $table->unique(['program_commit_id', 'uuid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('program_days');
    }
};
