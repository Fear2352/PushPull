<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class WorkoutCommit extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'name',
        'message',
        'created_by',
        'workout_id',
        'hash',
        'parent_commit_id',
        'merge_parent_commit_id',
    ];

    /**
     * Bump the parent workout's `updated_at` whenever a commit is created
     * or saved (vcs_engine_fixes.md Phase E, MT-168). Listings render
     * "Updated X ago" off `workouts.updated_at`; without `$touches`, a
     * fresh commit on an old asset would still show the seed/create
     * timestamp. Star + fork actions intentionally do NOT touch — those
     * are different actions from "asset content changed", and updating
     * a star count shouldn't shift the freshness signal in listings.
     */
    protected $touches = ['workout'];

    public function workout(): BelongsTo
    {
        return $this->belongsTo(Workout::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function parent(): BelongsTo
    {
        return $this->belongsTo(self::class, 'parent_commit_id');
    }

    public function mergeParent(): BelongsTo
    {
        return $this->belongsTo(self::class, 'merge_parent_commit_id');
    }

    /**
     * Direct children of this commit (commits whose parent_commit_id is this commit).
     * Used by HasCommits::tipCommits() to find commits with no children.
     */
    public function children(): HasMany
    {
        return $this->hasMany(self::class, 'parent_commit_id');
    }

    /**
     * Commits that used this commit as their merge parent.
     * Used by HasCommits::tipCommits() — a merged commit is no longer a tip.
     */
    public function mergeChildren(): HasMany
    {
        return $this->hasMany(self::class, 'merge_parent_commit_id');
    }

    /**
     * Top-level blocks for this commit (blocks with no parent).
     */
    public function blocks(): HasMany
    {
        return $this->hasMany(WorkoutBlock::class);
    }

    /**
     * Scope-binding relation for the `{target}` route parameter on
     * diff routes. See ExerciseBundleCommit::targets() for context.
     */
    public function targets(): HasMany
    {
        return $this->hasMany(self::class, 'workout_id', 'workout_id');
    }

    /**
     * Route-model-binding: accept either the numeric primary key
     * (legacy bookmarks) or the 64-hex content hash (MT-67 canonical
     * form).
     */
    public function resolveRouteBinding($value, $field = null)
    {
        if ($field !== null) {
            return $this->where($field, $value)->first();
        }
        if (is_string($value) && preg_match('/^[0-9a-f]{64}$/i', $value) === 1) {
            return $this->where('hash', $value)->first();
        }
        return $this->where($this->getKeyName(), $value)->first();
    }

    /**
     * Scoped binding for `{target}` on the diff route. Accepts hash or id.
     */
    public function resolveChildRouteBinding($childType, $value, $field)
    {
        $relationship = $this->{$this->childRouteBindingRelationshipName($childType)}();
        if ($field === null && is_string($value) && preg_match('/^[0-9a-f]{64}$/i', $value) === 1) {
            return $relationship->where('hash', $value)->first();
        }
        $field = $field ?: $relationship->getRelated()->getRouteKeyName();
        return $relationship->where($field, $value)->first();
    }
}
