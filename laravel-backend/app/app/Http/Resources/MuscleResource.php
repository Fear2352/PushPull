<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class MuscleResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'latin_name' => $this->latin_name,
            'display_name' => $this->display_name,
            'sort_order' => $this->sort_order,
            'muscle_group_id' => $this->muscle_group_id,
            'muscle_group' => $this->whenLoaded('muscleGroup', fn () => [
                'id' => $this->muscleGroup->id,
                'name' => $this->muscleGroup->name,
                'display_name' => $this->muscleGroup->display_name,
                'svg_region_id' => $this->muscleGroup->svg_region_id,
            ]),
        ];
    }
}
