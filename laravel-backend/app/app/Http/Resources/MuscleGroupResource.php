<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class MuscleGroupResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'latin_name' => $this->latin_name,
            'display_name' => $this->display_name,
            'svg_region_id' => $this->svg_region_id,
            'sort_order' => $this->sort_order,
        ];
    }
}
