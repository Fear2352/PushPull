<?php

namespace App\Http\Resources\Export;

use App\Models\ExerciseBundle;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Neutral export shape for an exercise bundle. Inlines every commit's
 * exercise content via `ExportExerciseResource` — no FK references,
 * no commit hashes, no parent commit ids.
 *
 * Caller is responsible for eager-loading
 * `commits.exercises.exercise.{visibilityType, exerciseMuscles.muscle.muscleGroup, exerciseMuscles.category}`
 * (see `ExerciseBundleCommitService::COMMIT_EAGER_LOADS`).
 *
 * @property-read ExerciseBundle $resource
 */
class ExportExerciseBundleResource extends JsonResource
{
    public function toArray($request): array
    {
        /** @var ExerciseBundle $bundle */
        $bundle = $this->resource;

        return [
            'name' => $bundle->name,
            'description' => $bundle->description,
            'visibility' => $bundle->visibilityType->name,
            'commits' => $bundle->commits
                ->sortBy('id')
                ->values()
                ->map(fn ($commit) => [
                    'commit_message' => $commit->message,
                    // Order by `id` — `exercise_bundle_exercise` rows have no
                    // `order_index` column (bundles are unordered sets, not
                    // ordered sequences); insertion order via PK gives a stable
                    // export ordering.
                    'exercises' => $commit->exercises
                        ->sortBy('id')
                        ->values()
                        ->map(fn ($be) => (new ExportExerciseResource($be->exercise))->toArray($request))
                        ->all(),
                ])
                ->all(),
        ];
    }
}
