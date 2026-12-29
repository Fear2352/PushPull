<?php

namespace App\Models\Traits;

use Illuminate\Database\Eloquent\Relations\HasMany;

trait HasCommits
{
    abstract public function commits(): HasMany;

    public function tipCommits(): HasMany
    {
        return $this->commits()
            ->whereDoesntHave('children')
            ->whereDoesntHave('mergeChildren');
    }

    /**
     * Scoped route-model-binding for the `{commit}` child of this repo
     * (ExerciseBundle, Workout, Program). The `{commit}` segment accepts
     * either the numeric primary key (legacy bookmarks) or the 64-hex
     * content hash (MT-67 canonical form). Laravel's default resolution
     * would filter by `id` and throw a bigint type error on a hash. See
     * the corresponding Commit model `resolveRouteBinding` for the
     * top-level (non-scoped) variant.
     */
    public function resolveChildRouteBinding($childType, $value, $field)
    {
        $relationship = $this->{$this->childRouteBindingRelationshipName($childType)}();
        if ($childType === 'commit' && $field === null && is_string($value) && preg_match('/^[0-9a-f]{64}$/i', $value) === 1) {
            return $relationship->where('hash', $value)->first();
        }
        $field = $field ?: $relationship->getRelated()->getRouteKeyName();
        return $relationship->where($field, $value)->first();
    }
}
