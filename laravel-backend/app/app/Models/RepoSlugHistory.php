<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Polymorphic history table for old repo slugs.
 *
 * Every time a repo's name changes in a way that produces a new slug,
 * the HasSlug trait's `updating` hook inserts a row here recording the
 * old slug. The router's `->missing()` handler (see SlugRedirectService)
 * looks up this table to 301-redirect stale URLs to the current slug.
 *
 * There is NO updated_at column — a history row is immutable once
 * written. The schema defines `created_at` with `useCurrent()` so inserts
 * populate automatically.
 *
 * Lifecycle:
 * - INSERT on rename (via HasSlug::updating hook).
 * - SELECT on stale-URL hit (via SlugRedirectService::redirect).
 * - DELETE on force-delete of the owning repo (via HasSlug::deleting).
 * - Soft-deleted repos keep their history so the undelete path can
 *   still resolve old URLs.
 *
 * This table is polymorphic: `repo_type` is one of 'exercise', 'bundle',
 * 'workout', 'program' (fixed strings, not class names — class renames
 * don't break history lookups). There is NO database-level FK on
 * repo_id for the same reason — polymorphic references cannot have a
 * cascade, so the HasSlug trait handles cleanup in the `deleting` hook.
 */
class RepoSlugHistory extends Model
{
    /**
     * Only `created_at` is tracked. Eloquent's default mass-timestamp
     * behaviour would try to maintain `updated_at` too; setting this
     * constant to null tells Eloquent "there is no updated_at column".
     */
    public const UPDATED_AT = null;

    protected $table = 'repo_slug_history';

    protected $fillable = [
        'repo_type',
        'repo_id',
        'created_by',
        'old_slug',
    ];

    protected function casts(): array
    {
        return [
            'repo_id' => 'integer',
            'created_by' => 'integer',
        ];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
