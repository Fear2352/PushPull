<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ProgramDay extends Model
{
    protected $fillable = [
        'uuid',
        'program_commit_id',
        'day_index',
        'is_rest_day',
    ];

    protected function casts(): array
    {
        return [
            'day_index' => 'integer',
            'is_rest_day' => 'boolean',
        ];
    }

    public function commit(): BelongsTo
    {
        return $this->belongsTo(ProgramCommit::class, 'program_commit_id');
    }

    public function items(): HasMany
    {
        return $this->hasMany(ProgramDayItem::class);
    }
}
