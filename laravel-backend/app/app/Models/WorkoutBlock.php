<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class WorkoutBlock extends Model
{
    protected $fillable = [
        'uuid',
        'workout_commit_id',
        'parent_block_id',
        'order_index',
        'block_type_id',
        'sets',
        'rest_after_round_seconds',
    ];

    protected function casts(): array
    {
        return [
            'order_index' => 'integer',
            'sets' => 'integer',
            'rest_after_round_seconds' => 'integer',
        ];
    }

    public function commit(): BelongsTo
    {
        return $this->belongsTo(WorkoutCommit::class, 'workout_commit_id');
    }

    public function parentBlock(): BelongsTo
    {
        return $this->belongsTo(self::class, 'parent_block_id');
    }

    public function childBlocks(): HasMany
    {
        return $this->hasMany(self::class, 'parent_block_id');
    }

    public function exercises(): HasMany
    {
        return $this->hasMany(WorkoutBlockExercise::class);
    }

    public function blockType(): BelongsTo
    {
        return $this->belongsTo(BlockType::class);
    }
}
