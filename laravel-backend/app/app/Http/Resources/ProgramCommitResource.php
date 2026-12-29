<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ProgramCommitResource extends JsonResource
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
            // MT-186 / Phase 68 — expose `days_count` so the activation
            // dialog can compute the program's natural end date and warn
            // the user when their picked `end_date` exceeds it. Prefers
            // the `withCount('days')` magic attribute (set by the index
            // endpoint), falls back to the eager-loaded `days` relation
            // count (set by `COMMIT_EAGER_LOADS` on `show` + create
            // paths), and finally to a direct `days()->count()` query
            // for any caller that built a commit without either. The
            // direct query is N+1-safe in callers we control because
            // the index endpoint adds `withCount`; documented here so
            // future callers (e.g. ad-hoc admin tools) understand the
            // trade-off.
            'days_count' => (int) ($this->days_count
                ?? ($this->relationLoaded('days')
                    ? $this->days->count()
                    : $this->days()->count())),
            'days' => $this->when(
                $this->relationLoaded('days'),
                fn () => ProgramDayResource::collection(
                    $this->days->sortBy('day_index')->values()
                ),
            ),
            'created_at' => $this->created_at,
        ];
    }
}
