<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ExerciseResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'slug' => $this->slug,
            'description' => $this->description,
            'creator' => [
                'id' => $this->creator->id,
                'username' => $this->creator->username,
            ],
            'visibility_type_id' => $this->visibility_type_id,
            'visibility' => $this->visibilityType->name,
            'is_forked' => $this->is_forked,
            'forked_origin_id' => $this->forked_origin_id,
            // FR2 (frontend repo slug rework): embed the origin's
            // `(creator.username, slug, name)` tuple when the relation is
            // loaded so the ForkBadge can link back to the origin without
            // a second API round-trip keyed by integer id. Gated on
            // `relationLoaded` so list endpoints (which don't eager-load
            // the relation) skip the embed and stay cheap.
            'forked_origin' => $this->when(
                $this->relationLoaded('forkedOrigin') && $this->forkedOrigin !== null,
                fn () => [
                    'slug' => $this->forkedOrigin->slug,
                    'name' => $this->forkedOrigin->name,
                    'creator' => [
                        'username' => $this->forkedOrigin->creator->username,
                    ],
                ],
            ),
            'is_library' => $this->is_library,
            'muscles' => ExerciseMuscleResource::collection($this->exerciseMuscles),
            'stars_count' => $this->stars_count ?? $this->starsCount(),
            'is_starred' => $this->when(
                $request->user() !== null,
                fn () => $this->is_starred ?? $this->isStarredBy($request->user()->id),
            ),
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
