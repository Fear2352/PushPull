<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ExerciseBundleExercise extends Model
{
    protected $table = 'exercise_bundle_exercise';

    protected $fillable = [
        'uuid',
        'exercise_bundle_commit_id',
        'exercise_id',
    ];

    public function commit(): BelongsTo
    {
        return $this->belongsTo(ExerciseBundleCommit::class, 'exercise_bundle_commit_id');
    }

    public function exercise(): BelongsTo
    {
        return $this->belongsTo(Exercise::class);
    }
}
