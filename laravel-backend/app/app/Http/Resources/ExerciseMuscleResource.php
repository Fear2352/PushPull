<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ExerciseMuscleResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'muscle_id' => $this->muscle_id,
            'muscle_name' => $this->muscle->name,
            'muscle_display_name' => $this->muscle->display_name,
            'muscle_group_id' => $this->muscle->muscle_group_id,
            'muscle_group_name' => $this->muscle->muscleGroup?->name,
            'muscle_group_display_name' => $this->muscle->muscleGroup?->display_name,
            'category_id' => $this->category_id,
            'category_name' => $this->category->name,
        ];
    }
}
