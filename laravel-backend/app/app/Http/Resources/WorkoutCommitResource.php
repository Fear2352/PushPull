<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class WorkoutCommitResource extends JsonResource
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
            'blocks' => $this->when(
                $this->relationLoaded('blocks'),
                fn () => WorkoutBlockResource::collection(
                    $this->blocks->whereNull('parent_block_id')->sortBy('order_index')->values()
                ),
            ),
            // MT-190: parent-workout context. Only emitted when the
            // controller has attached the workout relation (via
            // setRelation in show, or eager-load in any future
            // workout-context endpoint). The commits-list endpoint
            // intentionally does NOT load the workout (every list item
            // belongs to the same workout — redundant), so list responses
            // keep their slim shape via the relationLoaded gate.
            'workout_name' => $this->when(
                $this->relationLoaded('workout'),
                fn () => $this->workout?->name,
            ),
            'workout_slug' => $this->when(
                $this->relationLoaded('workout'),
                fn () => $this->workout?->slug,
            ),
            'workout_creator' => $this->when(
                $this->relationLoaded('workout') && $this->workout?->creator !== null,
                fn () => [
                    'id' => $this->workout->creator->id,
                    'username' => $this->workout->creator->username,
                ],
            ),
            'created_at' => $this->created_at,
        ];
    }
}
