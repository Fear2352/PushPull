<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class ExerciseBundleCommit extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'name',
        'message',
        'created_by',
        'exercise_bundle_id',
        'hash',
        'parent_commit_id',
        'merge_parent_commit_id',
    ];

    /**
     * Bump the parent bundle's `updated_at` whenever a commit is created
     * or saved (vcs_engine_fixes.md Phase E, MT-168). See WorkoutCommit
     * for the full rationale; star + fork explicitly do NOT touch.
     * Relation name is `bundle` (not `exerciseBundle`) — matches the
     * existing convention here.
     */
    protected $touches = ['bundle'];

    public function bundle(): BelongsTo
    {
        return $this->belongsTo(ExerciseBundle::class, 'exercise_bundle_id');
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

    public function exercises(): HasMany
    {
        return $this->hasMany(ExerciseBundleExercise::class, 'exercise_bundle_commit_id');
    }

    /**
     * Route-model-binding for the `{commit}` URL segment. Accepts either
     * the numeric primary key (legacy bookmarks) OR the 64-hex content
     * hash (the canonical form exposed to users — MT-67). Hashes are
     * globally unique per repo type by construction; numeric ids are the
     * table primary key.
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
     * Scoped binding for the `{target}` child param on the diff route.
     * Extends the hash-or-id resolution to the scoped lookup so
     * `/commits/{commit}/diff/{target}` accepts a hash for BOTH params.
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

    /**
     * Scope-binding relation for the `{target}` route parameter on
     * diff routes (`/commits/{commit}/diff/{target}`). Laravel's
     * `->scopeBindings()` on the route attempts to scope `{target}`
     * to its parent `{commit}` via a relation method named after the
     * plural of the child param. Return all commits sharing the same
     * bundle — the diff controller then verifies both commits are on
     * the same bundle explicitly as defence in depth.
     */
    public function targets(): HasMany
    {
        return $this->hasMany(self::class, 'exercise_bundle_id', 'exercise_bundle_id');
    }
}
