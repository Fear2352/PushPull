<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ProgramDayResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'day_index' => $this->day_index,
            'is_rest_day' => $this->is_rest_day,
            'items' => $this->when(
                $this->relationLoaded('items'),
                fn () => ProgramDayItemResource::collection($this->items),
            ),
        ];
    }
}
