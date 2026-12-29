<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class WorkoutBlockResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'block_type_id' => $this->block_type_id,
            'block_type' => $this->when(
                $this->relationLoaded('blockType'),
                fn () => $this->blockType->name,
            ),
            'order_index' => $this->order_index,
            'sets' => $this->sets,
            'rest_after_round_seconds' => $this->rest_after_round_seconds,
            'exercises' => $this->when(
                $this->relationLoaded('exercises'),
                fn () => WorkoutBlockExerciseResource::collection(
                    $this->exercises->sortBy('order_index')->values()
                ),
            ),
            'children' => $this->when(
                $this->relationLoaded('childBlocks'),
                fn () => WorkoutBlockResource::collection(
                    $this->childBlocks->sortBy('order_index')->values()
                ),
            ),
        ];
    }
}
