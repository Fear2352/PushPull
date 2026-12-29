<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('exercise_bundle_commits', function (Blueprint $table) {
            $table->unique(['exercise_bundle_id', 'hash']);
        });

        Schema::table('workout_commits', function (Blueprint $table) {
            $table->unique(['workout_id', 'hash']);
        });

        Schema::table('program_commits', function (Blueprint $table) {
            $table->unique(['program_id', 'hash']);
        });
    }

    public function down(): void
    {
        Schema::table('exercise_bundle_commits', function (Blueprint $table) {
            $table->dropUnique(['exercise_bundle_id', 'hash']);
        });

        Schema::table('workout_commits', function (Blueprint $table) {
            $table->dropUnique(['workout_id', 'hash']);
        });

        Schema::table('program_commits', function (Blueprint $table) {
            $table->dropUnique(['program_id', 'hash']);
        });
    }
};
