<?php

namespace App\Models\Traits;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

trait Forkable
{
    public function forkedOrigin(): BelongsTo
    {
        return $this->belongsTo(static::class, 'forked_origin_id');
    }

    public function forks(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(static::class, 'forked_origin_id');
    }
}
