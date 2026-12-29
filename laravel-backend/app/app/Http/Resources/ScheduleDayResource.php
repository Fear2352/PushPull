<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ScheduleDayResource extends JsonResource
{
    /**
     * The resource wraps a raw array with: date, day_index, day (ProgramDay|null),
     * and optionally active_program_id/program_name for aggregate schedules.
     */
    public function toArray(Request $request): array
    {
        $day = $this->resource['day'] ?? null;

        $result = [
            'date' => $this->resource['date'],
            'day_index' => $this->resource['day_index'],
            'is_rest_day' => $day?->is_rest_day ?? null,
        ];

        // Include active program context in aggregate schedule responses.
        if (isset($this->resource['active_program_id'])) {
            $result['active_program_id'] = $this->resource['active_program_id'];
            $result['program_name'] = $this->resource['program_name'] ?? null;
        }

        if ($day !== null && $day->relationLoaded('items')) {
            $result['items'] = ProgramDayItemResource::collection($day->items);
        }

        return $result;
    }
}
