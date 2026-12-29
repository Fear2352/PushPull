<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class MuscleGroup extends Model
{
    protected $fillable = ['name', 'latin_name', 'display_name', 'svg_region_id', 'sort_order'];

    /**
     * `name_lower` is a Postgres GENERATED STORED column backing
     * case-insensitive name lookups in DiscoverService::resolveMuscleIds
     * (Reaudit Features 01–09 / M4). Hidden for the same reason Muscle
     * hides its own `name_lower`.
     */
    protected $hidden = ['name_lower'];

    public function muscles(): HasMany
    {
        return $this->hasMany(Muscle::class)->orderBy('sort_order')->orderBy('name');
    }
}
