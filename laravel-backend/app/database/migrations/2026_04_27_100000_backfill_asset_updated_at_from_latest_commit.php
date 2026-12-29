<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Backfill `updated_at` on each asset table to the maximum of its
 * existing value and the latest non-soft-deleted commit's `created_at`
 * (vcs_engine_fixes.md Phase E, MT-168).
 *
 * Pre-`$touches`: committing to an asset bumped the commit's row but
 * left `assets.updated_at` at the seed/create time. Listings render
 * "Updated X ago" off `assets.updated_at`, so the user saw stale
 * timestamps on freshly-committed assets. Phase E.1 fixes the on-write
 * path via Eloquent's `$touches`. This migration heals the historic
 * data so the first listing render after deploy already reads accurate
 * timestamps.
 *
 * Idempotent: re-running is a no-op once `updated_at >= latest commit's
 * created_at` for every row. The query uses `GREATEST` (Postgres
 * built-in) so the asset's existing value wins when it's newer than
 * the latest commit (e.g. metadata-update path that bumped updated_at
 * but didn't create a commit).
 *
 * Operates on three asset surfaces: workouts, programs, exercise_bundles.
 * Exercises don't have a separate commit table — their content updates
 * already bump `exercises.updated_at` via Eloquent's default behaviour.
 *
 * Logs a row count per table so post-deploy audits can verify the run
 * touched the expected scope.
 */
return new class extends Migration
{
    public function up(): void
    {
        $report = [];

        $surfaces = [
            ['workouts', 'workout_commits', 'workout_id'],
            ['programs', 'program_commits', 'program_id'],
            ['exercise_bundles', 'exercise_bundle_commits', 'exercise_bundle_id'],
        ];

        foreach ($surfaces as [$assetTable, $commitTable, $fk]) {
            $sql = <<<SQL
                UPDATE {$assetTable} a
                SET updated_at = GREATEST(a.updated_at, c.latest_commit_created_at)
                FROM (
                    SELECT {$fk} AS asset_id, MAX(created_at) AS latest_commit_created_at
                    FROM {$commitTable}
                    WHERE deleted_at IS NULL
                    GROUP BY {$fk}
                ) c
                WHERE a.id = c.asset_id
                  AND a.updated_at < c.latest_commit_created_at
            SQL;

            DB::transaction(function () use ($sql, $assetTable, &$report): void {
                $rows = DB::affectingStatement($sql);
                $report[$assetTable] = $rows;
            });
        }

        Log::info('vcs_engine_fixes Phase E.2 backfill', $report);
    }

    public function down(): void
    {
        // Forward-only — the original `updated_at` values aren't kept
        // anywhere reversible. The "down" of this migration is "the
        // listings show old timestamps again", which isn't worth
        // recording. No-op down() is the canonical pattern for one-shot
        // data fixes (mirrors VCS Engine Fixes Phase D's
        // renumber_duplicate_program_commit_days migration).
    }
};
