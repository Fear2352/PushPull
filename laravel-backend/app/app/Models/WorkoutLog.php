<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Facades\DB;

class WorkoutLog extends Model
{
    protected $fillable = [
        'user_id',
        'workout_commit_id',
        'user_active_program_id',
        'performed_at',
        'notes',
        'rpe',
        'user_log_index',
    ];

    protected function casts(): array
    {
        return [
            'performed_at' => 'datetime',
            'rpe' => 'integer',
            'user_log_index' => 'integer',
        ];
    }

    protected static function booted(): void
    {
        // Per-user URL-facing index. Serialised per-user via a Postgres
        // advisory transaction lock so concurrent inserts for the same user
        // can't collide on the (user_id, user_log_index) unique index.
        // The two-arg form (namespace, user_id) keeps the lock keyspace
        // private to this model. The lock auto-releases at transaction
        // end; the controller's DB::transaction wraps the surrounding
        // INSERT in the same transaction so the MAX read + INSERT are
        // serialised together. Idempotent middleware on the create route
        // covers double-submit retries.
        static::creating(function (WorkoutLog $log): void {
            if ($log->user_log_index !== null) {
                return;
            }

            DB::statement(
                'SELECT pg_advisory_xact_lock(?, ?)',
                [self::USER_LOG_INDEX_LOCK_NS, $log->user_id]
            );

            $max = DB::table('workout_logs')
                ->where('user_id', $log->user_id)
                ->max('user_log_index');

            $log->user_log_index = ((int) $max) + 1;
        });
    }

    // Stable namespace key for pg_advisory_xact_lock — derived once from
    // a fixed string and pinned here. Two-arg lock form keeps the keyspace
    // partitioned away from any other model that might use advisory locks.
    private const USER_LOG_INDEX_LOCK_NS = 0x77_6c_69_64; // 'wlid'

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function workoutCommit(): BelongsTo
    {
        return $this->belongsTo(WorkoutCommit::class);
    }

    public function userActiveProgram(): BelongsTo
    {
        return $this->belongsTo(UserActiveProgram::class);
    }

    public function exerciseLogs(): HasMany
    {
        return $this->hasMany(WorkoutExerciseLog::class);
    }
}
