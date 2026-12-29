<?php

namespace App\Http\Resources\Export;

use App\Models\Workout;
use App\Models\WorkoutBlock;
use App\Models\WorkoutCommit;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Neutral export shape for a workout. Inlines the full block tree of every
 * commit recursively (max depth 10 per `WorkoutCommitService::MAX_BLOCK_DEPTH`).
 *
 * The block-tree serialiser is exposed as a public static helper so
 * `ExportProgramResource` and `ExportWorkoutLogResource` can reuse it for
 * inlined-workout content (program day items pin a workout commit; logs pin
 * a workout snapshot).
 *
 * Caller is responsible for eager-loading the recursive block tree via
 * `WorkoutCommitService::commitEagerLoads()`.
 *
 * @property-read Workout $resource
 */
class ExportWorkoutResource extends JsonResource
{
    public function toArray($request): array
    {
        /** @var Workout $workout */
        $workout = $this->resource;

        return [
            'name' => $workout->name,
            'description' => $workout->description,
            'visibility' => $workout->visibilityType->name,
            'commits' => $workout->commits
                ->sortBy('id')
                ->values()
                ->map(fn ($commit) => self::commitToArray($commit, $request))
                ->all(),
        ];
    }

    /**
     * Serialise a single workout commit (used by both per-asset and
     * profile-bundle export paths). Public so `ExportProgramResource` /
     * `ExportWorkoutLogResource` can pin a single workout commit (a day's
     * pinned workout, a log's workout snapshot) without re-walking the
     * commit collection.
     */
    public static function commitToArray(WorkoutCommit $commit, $request): array
    {
        return [
            'commit_message' => $commit->message,
            'blocks' => $commit->blocks
                ->whereNull('parent_block_id')
                ->sortBy('order_index')
                ->values()
                ->map(fn ($block) => self::blockToArray($block, $request))
                ->all(),
        ];
    }

    /**
     * Serialise a single block + recurse into its children. Bottom-out is
     * implicit — when a block has zero children, `children` is an empty array.
     */
    private static function blockToArray(WorkoutBlock $block, $request): array
    {
        return [
            'block_type' => $block->blockType->name,
            'sets' => $block->sets,
            'rest_after_round_seconds' => $block->rest_after_round_seconds,
            'order_index' => $block->order_index,
            'exercises' => $block->exercises
                ->sortBy('order_index')
                ->values()
                ->map(fn ($be) => [
                    'order_index' => $be->order_index,
                    'target_rep_range_min' => $be->target_rep_range_min,
                    'target_rep_range_max' => $be->target_rep_range_max,
                    'exercise' => (new ExportExerciseResource($be->exercise))->toArray($request),
                ])
                ->all(),
            'children' => $block->childBlocks
                ->sortBy('order_index')
                ->values()
                ->map(fn ($child) => self::blockToArray($child, $request))
                ->all(),
        ];
    }
}
