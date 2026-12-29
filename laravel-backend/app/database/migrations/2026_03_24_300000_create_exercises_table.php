<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('exercises', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->text('description')->nullable();
            $table->foreignId('created_by')->constrained('users')->cascadeOnDelete();
            $table->foreignId('visibility_type_id')->constrained('visibility_types')->restrictOnDelete();
            $table->boolean('is_forked')->default(false);
            $table->foreignId('forked_origin_id')->nullable()->constrained('exercises')->nullOnDelete();
            $table->boolean('is_library')->default(true);
            $table->timestamps();
            $table->softDeletes();
        });

        DB::statement(<<<'SQL'
            ALTER TABLE exercises
            ADD COLUMN search_vector tsvector
            GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(description, '')), 'B')
            ) STORED
        SQL);

        DB::statement('CREATE INDEX exercises_search_idx ON exercises USING GIN (search_vector)');

        // Partial unique index — dedupe key for implicit forks.
        // `ForkService::findOrCreateImplicitFork` looks up an existing
        // hidden fork by (forked_origin_id, created_by) where
        // `is_library=false`. The DB enforces uniqueness so that a
        // concurrent race between two HTTP requests cannot produce two
        // hidden forks of the same origin for the same user.
        // Explicit forks (`is_library=true`) are NOT deduped — the user
        // clicking Fork on the same repo twice is a legitimate
        // intent to own two copies.
        // Soft-deleted rows are excluded so a user who deleted their
        // hidden fork can regenerate it on the next cross-owner pick.
        DB::statement(<<<'SQL'
            CREATE UNIQUE INDEX exercises_implicit_fork_unique
            ON exercises (forked_origin_id, created_by)
            WHERE is_library = false
              AND forked_origin_id IS NOT NULL
              AND deleted_at IS NULL
        SQL);
    }

    public function down(): void
    {
        Schema::dropIfExists('exercises');
    }
};
