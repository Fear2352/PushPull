<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Pass-through Resource for unified-library items.
 *
 * `UserLibraryService` already serialises each row through the
 * type-specific Resource (`ExerciseResource`, `ExerciseBundleResource`,
 * `WorkoutResource`, `ProgramResource`) and wraps the result in a
 * `{type, data: {...}}` discriminated-union envelope. The paginator
 * consumes these pre-serialised arrays, so all this Resource has to do
 * is hand them back unchanged — the wrapping `Resource::collection`
 * call adds the canonical `{data, links, meta}` paginator envelope.
 */
class UserLibraryItemResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        /** @var array{type: string, data: array<string, mixed>} $resource */
        $resource = $this->resource;

        return $resource;
    }
}
