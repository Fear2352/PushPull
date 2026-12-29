<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ExerciseBundleCommitResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'message' => $this->message,
            'hash' => $this->hash,
            'creator' => [
                'id' => $this->creator->id,
                'username' => $this->creator->username,
            ],
            'parent_commit_id' => $this->parent_commit_id,
            'merge_parent_commit_id' => $this->merge_parent_commit_id,
            'exercises' => $this->when(
                $this->relationLoaded('exercises'),
                fn () => ExerciseBundleExerciseResource::collection($this->exercises),
            ),
            'created_at' => $this->created_at,
        ];
    }
}
