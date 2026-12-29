<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('exercise_bundle_commits', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->text('message');
            $table->foreignId('created_by')->constrained('users')->cascadeOnDelete();
            $table->foreignId('exercise_bundle_id')->constrained('exercise_bundles')->cascadeOnDelete();
            $table->string('hash', 64);
            $table->foreignId('parent_commit_id')->nullable()->constrained('exercise_bundle_commits')->nullOnDelete();
            $table->foreignId('merge_parent_commit_id')->nullable()->constrained('exercise_bundle_commits')->nullOnDelete();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('exercise_bundle_commits');
    }
};
