<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ProgramDayItemResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'workout_commit_id' => $this->workout_commit_id,
            'workout_modifier_json' => $this->workout_modifier_json,
            'workout_commit' => $this->when(
                $this->relationLoaded('workoutCommit'),
                fn () => $this->workoutCommit ? [
                    'id' => $this->workoutCommit->id,
                    'name' => $this->workoutCommit->name,
                    'hash' => $this->workoutCommit->hash,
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
        ];
    }
}
