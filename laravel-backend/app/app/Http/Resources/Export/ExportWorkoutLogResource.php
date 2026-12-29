<?php

namespace App\Http\Resources\Export;

use App\Models\WorkoutLog;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Neutral export shape for a workout log. Inlines:
 *  - `workout_snapshot`: full block-tree content of the commit the log was
 *    performed against (resolved at export time, not at log time — the
 *    commit is already content-addressed so the snapshot is stable).
 *  - `exercise_actuals`: every set's `{exercise, order_index, set_index, reps, weight, rir}`.
 *
 * Caller is responsible for eager-loading the workoutCommit's block tree
 * via `WorkoutCommitService::commitEagerLoads()` and the exerciseLogs'
 * exercise + muscle chain.
 *
 * @property-read WorkoutLog $resource
 */
class ExportWorkoutLogResource extends JsonResource
{
    public function toArray($request): array
    {
        /** @var WorkoutLog $log */
        $log = $this->resource;

        $workoutSnapshot = null;
        if ($log->workoutCommit !== null) {
            $workout = $log->workoutCommit->workout;
            // workoutCommit may exist but its parent workout may have been
            // soft-deleted, leaving `workout` null. Guard so the export
            // doesn't 500 on edge cases — emit a content-only commit shape
            // when the parent workout is gone.
            if ($workout !== null) {
                $workoutSnapshot = [
                    'name' => $workout->name,
                    'description' => $workout->description,
                    'visibility' => $workout->visibilityType->name,
                    'commit' => ExportWorkoutResource::commitToArray($log->workoutCommit, $request),
                ];
            } else {
                $workoutSnapshot = [
                    'name' => null,
                    'description' => null,
                    'visibility' => null,
                    'commit' => ExportWorkoutResource::commitToArray($log->workoutCommit, $request),
                ];
            }
        }

        return [
            'performed_at' => $log->performed_at?->toIso8601String(),
            'rpe' => $log->rpe,
            'notes' => $log->notes,
            'workout_snapshot' => $workoutSnapshot,
            'exercise_actuals' => $log->exerciseLogs
                ->sortBy(['order_index', 'set_index'])
                ->values()
                ->map(fn ($el) => [
                    'order_index' => $el->order_index,
                    'set_index' => $el->set_index,
                    'reps' => $el->reps,
                    'weight' => (float) $el->weight,
                    'rir' => $el->rir,
                    'exercise' => (new ExportExerciseResource($el->exercise))->toArray($request),
                ])
                ->all(),
        ];
    }
}
