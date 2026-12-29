<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class WorkoutExerciseLog extends Model
{
    protected $fillable = [
        'workout_log_id',
        'workout_block_exercise_uuid',
        'exercise_id',
        'order_index',
        'set_index',
        'reps',
        'weight',
        'rir',
    ];

    protected function casts(): array
    {
        return [
            'order_index' => 'integer',
            'set_index' => 'integer',
            'reps' => 'integer',
            'weight' => 'decimal:2',
            'rir' => 'integer',
        ];
    }

    public function workoutLog(): BelongsTo
    {
        return $this->belongsTo(WorkoutLog::class);
    }

    public function exercise(): BelongsTo
    {
        return $this->belongsTo(Exercise::class);
    }
}
