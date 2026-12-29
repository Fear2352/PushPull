<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ActiveProgramResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'user_id' => $this->user_id,
            'program_commit_id' => $this->program_commit_id,
            'start_date' => $this->start_date->toDateString(),
            'end_date' => $this->end_date?->toDateString(),
            'repeat_forever' => $this->repeat_forever,
            // Position fields are always set by ActiveProgramController::enrichWithPosition
            // on every read path (index/store/show/update). The previous
            // $this->when(isset(...)) guards silently dropped legitimate null
            // values for current_day_index (returned by ProgramPositionService
            // whenever the date is before start, after end, or the program is
            // complete) because Eloquent's __isset returns false for nulls,
            // breaking the frontend Zod parse with an ApiShapeError. Emit
            // unconditionally — the frontend schema accepts number | null.
            'current_day_index' => $this->current_day_index,
            'total_days' => $this->total_days,
            'is_complete' => $this->is_complete,
            'program_commit' => $this->when(
                $this->relationLoaded('programCommit'),
                fn () => $this->programCommit ? [
                    'id' => $this->programCommit->id,
                    'name' => $this->programCommit->name,
                    'hash' => $this->programCommit->hash,
                    'program_id' => $this->programCommit->program_id,
                    'program_name' => $this->when(
                        $this->programCommit->relationLoaded('program'),
                        fn () => $this->programCommit->program?->name,
                    ),
                    'program_slug' => $this->when(
                        $this->programCommit->relationLoaded('program'),
                        fn () => $this->programCommit->program?->slug,
                    ),
                    'program_creator' => $this->when(
                        $this->programCommit->relationLoaded('program')
                            && $this->programCommit->program?->relationLoaded('creator'),
                        fn () => $this->programCommit->program?->creator ? [
                            'id' => $this->programCommit->program->creator->id,
                            'username' => $this->programCommit->program->creator->username,
                        ] : null,
                    ),
                ] : null,
            ),
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
