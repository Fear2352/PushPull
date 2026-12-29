<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class WorkoutLogResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'user_log_index' => $this->user_log_index,
            'user_id' => $this->user_id,
            'workout_commit_id' => $this->workout_commit_id,
            'user_active_program_id' => $this->user_active_program_id,
            'performed_at' => $this->performed_at->toIso8601String(),
            'notes' => $this->notes,
            'rpe' => $this->rpe,
            'workout_commit' => $this->when(
                $this->relationLoaded('workoutCommit'),
                fn () => $this->workoutCommit ? [
                    'id' => $this->workoutCommit->id,
                    'name' => $this->workoutCommit->name,
                    'workout_id' => $this->workoutCommit->workout_id,
                    'workout_name' => $this->when(
                        $this->workoutCommit->relationLoaded('workout'),
                        fn () => $this->workoutCommit->workout?->name,
                    ),
                    'workout_slug' => $this->when(
                        $this->workoutCommit->relationLoaded('workout'),
                        fn () => $this->workoutCommit->workout?->slug,
                    ),
                    'workout_creator' => $this->when(
                        $this->workoutCommit->relationLoaded('workout')
                            && $this->workoutCommit->workout?->relationLoaded('creator'),
                        fn () => $this->workoutCommit->workout?->creator ? [
                            'id' => $this->workoutCommit->workout->creator->id,
                            'username' => $this->workoutCommit->workout->creator->username,
                        ] : null,
                    ),
                ] : null,
            ),
            'exercise_logs' => $this->when(
                $this->relationLoaded('exerciseLogs'),
                fn () => WorkoutExerciseLogResource::collection(
                    $this->exerciseLogs->sortBy(['order_index', 'set_index'])->values()
                ),
            ),
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
