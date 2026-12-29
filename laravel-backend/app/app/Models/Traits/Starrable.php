<?php

namespace App\Models\Traits;

use App\Models\Star;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\MorphMany;

trait Starrable
{
    public function stars(): MorphMany
    {
        return $this->morphMany(Star::class, 'starrable');
    }

    public function starsCount(): int
    {
        return $this->stars()->count();
    }

    public function isStarredBy(int $userId): bool
    {
        return $this->stars()->where('user_id', $userId)->exists();
    }

    /**
     * Scope to add an `is_starred` boolean subselect for a given user.
     * Avoids N+1 queries in listing endpoints.
     * Sets the `is_starred_loaded` flag to distinguish "not loaded" from "loaded as false".
     */
    public function scopeWithIsStarred(Builder $query, ?int $userId): Builder
    {
        if ($userId === null) {
            return $query;
        }

        return $query->withExists([
            'stars as is_starred' => fn ($q) => $q->where('user_id', $userId),
        ]);
    }
}
