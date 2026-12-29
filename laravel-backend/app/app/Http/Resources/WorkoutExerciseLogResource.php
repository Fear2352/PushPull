<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class WorkoutExerciseLogResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'workout_log_id' => $this->workout_log_id,
            'workout_block_exercise_uuid' => $this->workout_block_exercise_uuid,
            'exercise_id' => $this->exercise_id,
            'order_index' => $this->order_index,
            'set_index' => $this->set_index,
            'reps' => $this->reps,
            'weight' => (float) $this->weight,
            'rir' => $this->rir,
            'exercise' => $this->when(
                $this->relationLoaded('exercise'),
                fn () => $this->exercise ? [
                    'id' => $this->exercise->id,
                    'name' => $this->exercise->name,
                    'creator' => $this->when(
                        $this->exercise->relationLoaded('creator'),
                        fn () => [
                            'id' => $this->exercise->creator->id,
                            'username' => $this->exercise->creator->username,
                        ],
                    ),
                    'muscles' => $this->when(
                        $this->exercise->relationLoaded('exerciseMuscles'),
                        fn () => $this->exercise->exerciseMuscles->map(fn ($em) => [
                            'muscle_id' => $em->muscle_id,
                            'muscle_name' => $em->relationLoaded('muscle') ? $em->muscle->name : null,
                            'category_id' => $em->category_id,
                            'category_name' => $em->relationLoaded('category') ? $em->category->name : null,
                        ])->all(),
                    ),
                ] : null,
            ),
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
