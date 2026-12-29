<?php

namespace App\Http\Resources\Export;

use App\Models\Exercise;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Neutral export shape for an exercise (`delete_account.md` Phase C, 2026-04-25).
 *
 * No identifiers, no creator, no timestamps, no slug. Inline-only — every
 * referenced muscle resolves to its `{muscle, muscle_group, category}`
 * triple so the export is self-describing.
 *
 * @property-read Exercise $resource
 */
class ExportExerciseResource extends JsonResource
{
    public function toArray($request): array
    {
        /** @var Exercise $exercise */
        $exercise = $this->resource;

        return [
            'name' => $exercise->name,
            'description' => $exercise->description,
            'visibility' => $exercise->visibilityType->name,
            'muscles' => $exercise->exerciseMuscles->map(fn ($em) => [
                'muscle' => $em->muscle->name,
                'muscle_group' => $em->muscle->muscleGroup->name,
                'category' => $em->category->name,
            ])->all(),
        ];
    }
}
