<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('visibility_types', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->timestamps();
        });

        Schema::create('muscle_groups', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('latin_name');
            $table->string('display_name');
            $table->string('svg_region_id')->nullable();
            $table->integer('sort_order')->default(0);
            $table->timestamps();
        });

        // Reaudit Features 01–09 / M4: case-insensitive muscle name lookup.
        // DiscoverService::resolveMuscleIds matches user-typed muscle names
        // case-insensitively. Storing a lowercased generated column + a
        // btree index on it lets `whereIn('name_lower', $requested)` use an
        // indexed equality lookup instead of a LOWER(name) full-table scan.
        // Generated column expression is server-side only — never part of
        // the API response (MuscleGroupResource + MuscleResource skip it).
        DB::statement(
            'ALTER TABLE muscle_groups '
            . 'ADD COLUMN name_lower VARCHAR(255) GENERATED ALWAYS AS (LOWER(name)) STORED'
        );
        DB::statement('CREATE INDEX muscle_groups_name_lower_idx ON muscle_groups (name_lower)');

        Schema::create('muscles', function (Blueprint $table) {
            $table->id();
            $table->foreignId('muscle_group_id')->constrained('muscle_groups')->restrictOnDelete();
            $table->string('name');
            $table->string('latin_name');
            $table->string('display_name');
            $table->integer('sort_order')->default(0);
            $table->timestamps();

            // Reaudit Features 01–09 / L5: an atomic muscle name must be
            // unique within its group (two groups MAY share a name if the
            // anatomy warrants it, but the same group cannot have two
            // muscles with the same name). Enforced here at the DB layer
            // in addition to the seeder's `firstOrCreate` key.
            $table->unique(['name', 'muscle_group_id'], 'muscles_name_muscle_group_id_unique');
        });

        // Reaudit Features 01–09 / M4: see `muscle_groups` above for rationale.
        DB::statement(
            'ALTER TABLE muscles '
            . 'ADD COLUMN name_lower VARCHAR(255) GENERATED ALWAYS AS (LOWER(name)) STORED'
        );
        DB::statement('CREATE INDEX muscles_name_lower_idx ON muscles (name_lower)');

        Schema::create('category', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->timestamps();
        });

        Schema::create('block_types', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->boolean('is_default')->default(false);
            $table->timestamps();
        });

        DB::statement('CREATE UNIQUE INDEX block_types_one_default ON block_types (is_default) WHERE is_default = true');
    }

    public function down(): void
    {
        Schema::dropIfExists('block_types');
        Schema::dropIfExists('category');
        Schema::dropIfExists('muscles');
        Schema::dropIfExists('muscle_groups');
        Schema::dropIfExists('visibility_types');
    }
};
