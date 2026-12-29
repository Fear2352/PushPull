<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ProgramDayItem extends Model
{
    protected $fillable = [
        'uuid',
        'program_day_id',
        'workout_commit_id',
        'workout_modifier_json',
    ];

    protected function casts(): array
    {
        return [
            'workout_modifier_json' => 'array',
        ];
    }

    public function day(): BelongsTo
    {
        return $this->belongsTo(ProgramDay::class, 'program_day_id');
    }

    public function workoutCommit(): BelongsTo
    {
        return $this->belongsTo(WorkoutCommit::class);
    }
}
