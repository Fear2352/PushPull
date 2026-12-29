<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class WorkoutBlockExerciseResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'order_index' => $this->order_index,
            'target_rep_range_min' => $this->target_rep_range_min,
            'target_rep_range_max' => $this->target_rep_range_max,
            'exercise' => $this->when(
                $this->relationLoaded('exercise'),
                fn () => new ExerciseResource($this->exercise),
            ),
        ];
    }
}
