<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class UserActiveProgram extends Model
{
    protected $fillable = [
        'user_id',
        'program_commit_id',
        'start_date',
        'end_date',
        'repeat_forever',
    ];

    protected function casts(): array
    {
        return [
            'start_date' => 'date',
            'end_date' => 'date',
            'repeat_forever' => 'boolean',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function programCommit(): BelongsTo
    {
        return $this->belongsTo(ProgramCommit::class);
    }
}
