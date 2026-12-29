<?php

use App\Services\Slug\Slugger;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Repo-slug rework — R1 foundation migration.
 *
 * Adds a `slug` column to each of the four repo tables, backfills every
 * existing row (including soft-deleted) via the Slugger service with
 * one-shot legacy-duplicate resolution, flips the column to NOT NULL,
 * installs a partial `UNIQUE(created_by, slug) WHERE deleted_at IS NULL`
 * index on each table, and creates the polymorphic `repo_slug_history`
 * table that R2's `->missing()` route handler uses for 301 redirects.
 *
 * All four steps run inside a single transaction so a failure mid-way
 * rolls back cleanly.
 *
 * IMPORTANT: the legacy-duplicate resolution here is the ONLY place in
 * the codebase where a slug collision is silently suffixed. New
 * application code (FormRequests) hard-rejects collisions at the 422
 * layer. The backfill suffix is a one-shot compatibility shim for any
 * pre-rework rows that share a name under the same owner.
 */
return new class extends Migration
{
    /**
     * @var string[]
     */
    private const REPO_TABLES = [
        'exercises',
        'exercise_bundles',
        'workouts',
        'programs',
    ];

    public function up(): void
    {
        // Step 1: add nullable slug column to every repo table.
        foreach (self::REPO_TABLES as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->string('slug', 80)->nullable()->after('name');
            });
        }

        // Step 2: create the polymorphic history table + its lookup
        // index. The table is created before the backfill so the
        // trait's restoring/deleting hooks could fire safely if any
        // test ran between these two steps — not strictly necessary
        // but keeps the schema state consistent at every point.
        Schema::create('repo_slug_history', function (Blueprint $table) {
            $table->id();
            $table->string('repo_type', 20);
            // Polymorphic — no FK on repo_id. App-level cleanup in
            // HasSlug::deleting cascades history on force-delete.
            $table->unsignedBigInteger('repo_id');
            $table->foreignId('created_by')->constrained('users')->cascadeOnDelete();
            $table->string('old_slug', 80);
            // Only created_at — history rows are immutable after
            // insert. No `$table->timestamps()` to avoid the
            // updated_at column Eloquent would otherwise manage.
            $table->timestamp('created_at')->useCurrent();
            $table->index(
                ['created_by', 'repo_type', 'old_slug'],
                'repo_slug_history_lookup'
            );
        });

        // Step 3: backfill slugs for every existing row. Include
        // soft-deleted rows so undelete can always find its slug. The
        // legacy-duplicate resolution keeps the lowest-id row's bare
        // slug and suffixes `-2`, `-3`, ... to subsequent duplicates
        // under the same owner.
        DB::transaction(function () {
            $slugger = new Slugger();
            foreach (self::REPO_TABLES as $table) {
                $this->backfillTable($table, $slugger);
            }
        });

        // Step 4: flip each slug column to NOT NULL now that the
        // backfill has populated every row, then install the partial
        // unique index. Laravel's Blueprint::unique() does not support
        // a partial WHERE predicate — we drop to raw SQL for that.
        foreach (self::REPO_TABLES as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->string('slug', 80)->nullable(false)->change();
            });
            $indexName = "{$table}_created_by_slug_unique";
            DB::statement(
                "CREATE UNIQUE INDEX {$indexName} "
                . "ON {$table} (created_by, slug) "
                . 'WHERE deleted_at IS NULL'
            );
        }
    }

    public function down(): void
    {
        // Drop the partial unique indexes first, then drop the slug
        // columns, then drop the history table. Inverse order of the
        // up() steps. `down()` is for dev-loop resets only — prod
        // migrations are one-way.
        foreach (self::REPO_TABLES as $table) {
            $indexName = "{$table}_created_by_slug_unique";
            DB::statement("DROP INDEX IF EXISTS {$indexName}");
            Schema::table($table, function (Blueprint $t) {
                $t->dropColumn('slug');
            });
        }
        Schema::dropIfExists('repo_slug_history');
    }

    /**
     * Backfill all rows in `$table` with a slug derived from `name`.
     * Uses an in-memory per-user map to resolve duplicates without a
     * DB round-trip per row.
     *
     * Handles three legacy edge cases:
     * - Empty slug (a name like "🔥💪"): rewritten to "legacy-repo".
     * - Reserved keyword (a name like "New"): rewritten to "legacy-new".
     * - Long name (>75 chars): truncated to 75 so there's room for a
     *   suffix of up to "-9999" within the 80-char column.
     *
     * After resolution, updates the row via `DB::table(...)` rather
     * than `Model::find(...)->save(...)` to bypass the HasSlug trait's
     * `creating`/`updating` hooks — those aren't set up for the
     * backfill path and would fight with our deterministic resolution.
     */
    private function backfillTable(string $table, Slugger $slugger): void
    {
        $rows = DB::table($table)
            ->orderBy('id')
            ->get(['id', 'name', 'created_by']);

        // Per-user assigned-slug set. Key: "{created_by}:{slug}".
        $assigned = [];

        foreach ($rows as $row) {
            $base = $this->deriveBackfillBase($slugger, (string) $row->name);

            $slug = $base;
            $suffix = 2;
            while (isset($assigned[$row->created_by . ':' . $slug])) {
                $slug = $base . '-' . $suffix;
                $suffix++;
                if ($suffix > 9999) {
                    throw new \RuntimeException(
                        "Failed to resolve slug collision during backfill for"
                        . " {$table} id={$row->id} (owner={$row->created_by}):"
                        . " exhausted suffix space with base '{$base}'."
                    );
                }
            }

            $assigned[$row->created_by . ':' . $slug] = true;

            DB::table($table)
                ->where('id', $row->id)
                ->update(['slug' => $slug]);
        }
    }

    /**
     * Produce a backfill-safe base slug from a legacy name.
     *
     * Reserves 5 characters of headroom (`-9999`) so the collision
     * suffixer can always write the result within the 80-char column
     * width without another truncation step.
     */
    private function deriveBackfillBase(Slugger $slugger, string $name): string
    {
        $base = $slugger->slug($name);

        if ($base === '') {
            // All-emoji / unicode-only name. `repo` is a generic
            // fallback; any collisions with other unnamed rows get
            // suffixed by the backfill loop.
            $base = 'legacy-repo';
        } elseif ($slugger->isReserved($base)) {
            // Legacy name that happens to match a reserved keyword —
            // prefix with `legacy-` so it's still unique under the
            // user and doesn't conflict with R2's nested routes.
            $base = 'legacy-' . $base;
        }

        // Ensure the base leaves room for a suffix of up to "-9999"
        // (5 chars) within the 80-char slug column. Trim from the end
        // to preserve the meaningful prefix.
        if (strlen($base) > 75) {
            $base = substr($base, 0, 75);
        }

        return $base;
    }
};
