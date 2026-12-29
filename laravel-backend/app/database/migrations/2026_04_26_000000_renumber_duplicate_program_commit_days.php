<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Data-fix for MT-165 (vcs_engine_fixes.md Phase D.2).
 *
 * Three-way merges produced before
 * `ProgramMergeService::renumberDayIndices` (Phase B.1) +
 * `WorkoutMergeService::renumberOrderIndices` (Phase B.3) landed
 * could persist duplicate sibling positional indices:
 *
 *   - `program_days.day_index` per `program_commit_id`
 *   - `workout_blocks.order_index` per (`workout_commit_id`,
 *     `parent_block_id`)
 *   - `workout_block_exercise.order_index` per `workout_block_id`
 *
 * (Bundles have no positional column — vcs_engine_fixes.md Phase B.2
 * verdict — so no scan needed there.)
 *
 * This migration scans for collision groups and renumbers in-place
 * using the same B.1 policy: rows are sorted by UUID lex order
 * within a collision group, the lex-smallest keeps its original
 * index, lex-larger rows shift to the next available index past
 * any pre-existing siblings.
 *
 * Each per-commit / per-block fix runs in its own transaction so
 * partial failures don't corrupt the rest of the table. The whole
 * migration is idempotent — once renumbered, re-running is a no-op.
 */
return new class extends Migration
{
    public function up(): void
    {
        $programCommitsFixed = $this->fixProgramDays();
        $workoutBlockGroupsFixed = $this->fixWorkoutBlocks();
        $workoutBlocksWithFixedExercises = $this->fixWorkoutBlockExercises();

        Log::info('vcs_engine_fixes.md Phase D.2 data-fix migration completed', [
            'program_commits_fixed' => $programCommitsFixed,
            'workout_block_groups_fixed' => $workoutBlockGroupsFixed,
            'workout_blocks_with_fixed_exercises' => $workoutBlocksWithFixedExercises,
        ]);
    }

    /**
     * Down is intentionally a no-op: renumbering is forward-only.
     * If the migration is rolled back, we can't reconstitute the
     * pre-fix duplicate-row state without losing newer commit data.
     * The original commit hashes are not affected (the renumber
     * adjusts row ordering metadata, not the canonical content
     * payload that the hash signs over).
     */
    public function down(): void
    {
        // no-op
    }

    /**
     * Scan + fix duplicate `(program_commit_id, day_index)` rows.
     * Returns the count of program commits that needed a fix.
     */
    private function fixProgramDays(): int
    {
        $affected = DB::table('program_days')
            ->select('program_commit_id')
            ->groupBy('program_commit_id', 'day_index')
            ->havingRaw('COUNT(*) > 1')
            ->pluck('program_commit_id')
            ->unique()
            ->all();

        foreach ($affected as $commitId) {
            DB::transaction(function () use ($commitId) {
                $rows = DB::table('program_days')
                    ->where('program_commit_id', $commitId)
                    ->orderBy('id')
                    ->get(['id', 'uuid', 'day_index'])
                    ->map(fn ($r) => [
                        'id' => $r->id,
                        'uuid' => $r->uuid,
                        'index' => $r->day_index,
                    ])
                    ->all();

                $renumbered = $this->renumber($rows);

                foreach ($renumbered as $i => $row) {
                    if ($row['index'] !== $rows[$i]['index']) {
                        DB::table('program_days')
                            ->where('id', $row['id'])
                            ->update(['day_index' => $row['index']]);
                    }
                }
            });
        }

        return count($affected);
    }

    /**
     * Scan + fix duplicate `(workout_commit_id, parent_block_id, order_index)`
     * rows. Returns the count of (commit, parent) sibling groups fixed.
     * Treats `parent_block_id IS NULL` as a single group (root-level
     * blocks per commit).
     */
    private function fixWorkoutBlocks(): int
    {
        // Postgres treats NULL as distinct in GROUP BY by default —
        // collisions on NULL parent (root-level siblings) are still
        // grouped together because a `(commit_id, NULL, order_index)`
        // tuple equals itself for grouping purposes.
        $affected = DB::table('workout_blocks')
            ->select('workout_commit_id', 'parent_block_id')
            ->groupBy('workout_commit_id', 'parent_block_id', 'order_index')
            ->havingRaw('COUNT(*) > 1')
            ->get()
            ->map(fn ($r) => [
                'commit_id' => $r->workout_commit_id,
                'parent_block_id' => $r->parent_block_id,
            ])
            ->unique(fn ($r) => $r['commit_id'].'|'.($r['parent_block_id'] ?? 'null'))
            ->values()
            ->all();

        foreach ($affected as $group) {
            DB::transaction(function () use ($group) {
                $query = DB::table('workout_blocks')
                    ->where('workout_commit_id', $group['commit_id']);

                if ($group['parent_block_id'] === null) {
                    $query->whereNull('parent_block_id');
                } else {
                    $query->where('parent_block_id', $group['parent_block_id']);
                }

                $rows = $query
                    ->orderBy('id')
                    ->get(['id', 'uuid', 'order_index'])
                    ->map(fn ($r) => [
                        'id' => $r->id,
                        'uuid' => $r->uuid,
                        'index' => $r->order_index,
                    ])
                    ->all();

                $renumbered = $this->renumber($rows);

                foreach ($renumbered as $i => $row) {
                    if ($row['index'] !== $rows[$i]['index']) {
                        DB::table('workout_blocks')
                            ->where('id', $row['id'])
                            ->update(['order_index' => $row['index']]);
                    }
                }
            });
        }

        return count($affected);
    }

    /**
     * Scan + fix duplicate `(workout_block_id, order_index)` rows
     * inside `workout_block_exercise`. Returns the count of blocks
     * whose exercise list needed a fix.
     */
    private function fixWorkoutBlockExercises(): int
    {
        $affected = DB::table('workout_block_exercise')
            ->select('workout_block_id')
            ->groupBy('workout_block_id', 'order_index')
            ->havingRaw('COUNT(*) > 1')
            ->pluck('workout_block_id')
            ->unique()
            ->all();

        foreach ($affected as $blockId) {
            DB::transaction(function () use ($blockId) {
                $rows = DB::table('workout_block_exercise')
                    ->where('workout_block_id', $blockId)
                    ->orderBy('id')
                    ->get(['id', 'uuid', 'order_index'])
                    ->map(fn ($r) => [
                        'id' => $r->id,
                        'uuid' => $r->uuid,
                        'index' => $r->order_index,
                    ])
                    ->all();

                $renumbered = $this->renumber($rows);

                foreach ($renumbered as $i => $row) {
                    if ($row['index'] !== $rows[$i]['index']) {
                        DB::table('workout_block_exercise')
                            ->where('id', $row['id'])
                            ->update(['order_index' => $row['index']]);
                    }
                }
            });
        }

        return count($affected);
    }

    /**
     * Apply the B.1 renumber policy to a flat sibling group. Mirrors
     * `ProgramMergeService::renumberDayIndices` and
     * `WorkoutMergeService::renumberOrderIndices` so future Phase D.2
     * re-runs against new corruption (none expected post-Phase B, but
     * defensive) produce identical output to a fresh merge.
     *
     * Input: `[ ['id' => int, 'uuid' => string, 'index' => int], ... ]`
     * Output: same shape with `index` collisions resolved.
     */
    private function renumber(array $rows): array
    {
        $byIndex = [];
        foreach ($rows as $i => $row) {
            $byIndex[$row['index']][] = $i;
        }

        $hasCollision = false;
        foreach ($byIndex as $positions) {
            if (count($positions) > 1) {
                $hasCollision = true;
                break;
            }
        }
        if (!$hasCollision) {
            return $rows;
        }

        $usedSet = [];
        foreach ($rows as $row) {
            $usedSet[$row['index']] = true;
        }

        $indices = array_keys($byIndex);
        sort($indices);

        foreach ($indices as $idx) {
            $positions = $byIndex[$idx];
            if (count($positions) <= 1) {
                continue;
            }

            usort($positions, fn ($a, $b) => strcmp($rows[$a]['uuid'], $rows[$b]['uuid']));

            for ($k = 1; $k < count($positions); $k++) {
                $candidate = $idx + 1;
                while (isset($usedSet[$candidate])) {
                    $candidate++;
                }
                $rows[$positions[$k]]['index'] = $candidate;
                $usedSet[$candidate] = true;
            }
        }

        return $rows;
    }
};
