<?php

namespace App\Http\Resources\Export;

use App\Models\Program;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Neutral export shape for a program. Inlines every commit's days/items
 * with the pinned workout commit's full block-tree content.
 *
 * Reuses `ExportWorkoutResource::commitToArray()` for the inlined workout
 * content so the program export carries the same content as the
 * standalone workout export — no FK references to the source workout.
 *
 * Caller is responsible for eager-loading the day → item → workoutCommit
 * → block-tree chain (see `ExportController::userBundle`).
 *
 * @property-read Program $resource
 */
class ExportProgramResource extends JsonResource
{
    public function toArray($request): array
    {
        /** @var Program $program */
        $program = $this->resource;

        return [
            'name' => $program->name,
            'description' => $program->description,
            'visibility' => $program->visibilityType->name,
            'commits' => $program->commits
                ->sortBy('id')
                ->values()
                ->map(fn ($commit) => [
                    'commit_message' => $commit->message,
                    'days' => $commit->days
                        ->sortBy('day_index')
                        ->values()
                        ->map(fn ($day) => [
                            'day_index' => $day->day_index,
                            'is_rest_day' => (bool) $day->is_rest_day,
                            // Items order — `program_day_items` has no
                            // `order_index` column; sort by id for a stable
                            // serialisation.
                            'items' => $day->items
                                ->sortBy('id')
                                ->values()
                                ->map(fn ($item) => [
                                    'workout_modifier' => $item->workout_modifier_json,
                                    'workout' => $this->workoutFromCommit($item->workoutCommit, $request),
                                ])
                                ->all(),
                        ])
                        ->all(),
                ])
                ->all(),
        ];
    }

    /**
     * Build a per-day-item workout payload that mirrors the standalone
     * workout-export shape — but pinned to a single commit (the one the
     * program day item references).
     *
     * Carries the full block-tree of THAT specific commit, plus the
     * parent workout's name + description + visibility (resolved via
     * the commit's `workout` relation).
     */
    private function workoutFromCommit($commit, $request): array
    {
        $workout = $commit->workout;

        return [
            'name' => $workout->name,
            'description' => $workout->description,
            'visibility' => $workout->visibilityType->name,
            'commit' => ExportWorkoutResource::commitToArray($commit, $request),
        ];
    }
}
