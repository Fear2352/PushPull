<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workouts', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->text('description')->nullable();
            $table->foreignId('created_by')->constrained('users')->cascadeOnDelete();
            $table->foreignId('visibility_type_id')->constrained('visibility_types')->restrictOnDelete();
            $table->boolean('is_forked')->default(false);
            $table->foreignId('forked_origin_id')->nullable()->constrained('workouts')->nullOnDelete();
            $table->boolean('is_library')->default(true);
            $table->timestamps();
            $table->softDeletes();
        });

        DB::statement(<<<'SQL'
            ALTER TABLE workouts
            ADD COLUMN search_vector tsvector
            GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(description, '')), 'B')
            ) STORED
        SQL);

        DB::statement('CREATE INDEX workouts_search_idx ON workouts USING GIN (search_vector)');

        // Partial unique index — dedupe key for implicit forks. See
        // `create_exercises_table.php` for the rationale.
        DB::statement(<<<'SQL'
            CREATE UNIQUE INDEX workouts_implicit_fork_unique
            ON workouts (forked_origin_id, created_by)
            WHERE is_library = false
              AND forked_origin_id IS NOT NULL
              AND deleted_at IS NULL
        SQL);
    }

    public function down(): void
    {
        Schema::dropIfExists('workouts');
    }
};
