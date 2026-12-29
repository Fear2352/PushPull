<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class WorkoutBlockExercise extends Model
{
    protected $table = 'workout_block_exercise';

    protected $fillable = [
        'uuid',
        'workout_block_id',
        'exercise_id',
        'order_index',
        'target_rep_range_min',
        'target_rep_range_max',
    ];

    protected function casts(): array
    {
        return [
            'order_index' => 'integer',
            'target_rep_range_min' => 'integer',
            'target_rep_range_max' => 'integer',
        ];
    }

    public function block(): BelongsTo
    {
        return $this->belongsTo(WorkoutBlock::class, 'workout_block_id');
    }

    public function exercise(): BelongsTo
    {
        return $this->belongsTo(Exercise::class);
    }
}
