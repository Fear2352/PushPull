<?php

namespace App\Models;

use App\Models\Traits\Forkable;
use App\Models\Traits\HasCommits;
use App\Models\Traits\HasSlug;
use App\Models\Traits\Starrable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

class Workout extends Model
{
    use SoftDeletes, HasCommits, Forkable, Starrable, HasSlug;

    protected $fillable = [
        'name',
        'slug',
        'description',
        'created_by',
        'visibility_type_id',
        'is_forked',
        'forked_origin_id',
        'is_library',
    ];

    public function repoSlugType(): string
    {
        return 'workout';
    }

    protected function casts(): array
    {
        return [
            'is_forked' => 'boolean',
            'is_library' => 'boolean',
        ];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function visibilityType(): BelongsTo
    {
        return $this->belongsTo(VisibilityType::class);
    }

    public function commits(): HasMany
    {
        return $this->hasMany(WorkoutCommit::class);
    }

    public function isOwner(int $userId): bool
    {
        return $this->created_by === $userId;
    }

    /**
     * Check if any of this workout's commits are pinned in a non-deleted program.
     */
    public function isPinnedInProgram(): bool
    {
        return DB::table('program_day_items')
            ->join('program_days', 'program_day_items.program_day_id', '=', 'program_days.id')
            ->join('program_commits', 'program_days.program_commit_id', '=', 'program_commits.id')
            ->join('programs', 'program_commits.program_id', '=', 'programs.id')
            ->whereNull('programs.deleted_at')
            ->whereIn('program_day_items.workout_commit_id', $this->commits()->select('id'))
            ->exists();
    }
}
