<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Muscle extends Model
{
    protected $fillable = ['muscle_group_id', 'name', 'latin_name', 'display_name', 'sort_order'];

    /**
     * `name_lower` is a Postgres GENERATED STORED column backing
     * case-insensitive name lookups in DiscoverService::resolveMuscleIds
     * (Reaudit Features 01–09 / M4). It is a DB implementation detail —
     * the API never exposes it. Hiding it here is belt-and-suspenders
     * for any caller that serialises a raw Muscle model without going
     * through MuscleResource.
     */
    protected $hidden = ['name_lower'];

    public function muscleGroup(): BelongsTo
    {
        return $this->belongsTo(MuscleGroup::class);
    }
}
