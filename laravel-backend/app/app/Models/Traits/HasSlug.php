<?php

namespace App\Models\Traits;

use App\Models\RepoSlugHistory;
use App\Services\Slug\Slugger;
use Illuminate\Validation\ValidationException;

/**
 * Slug lifecycle trait for repo models (Exercise, ExerciseBundle,
 * Workout, Program).
 *
 * Responsibilities:
 * - On create: auto-generate the slug from `name` if not pre-set. This
 *   is primarily a safety net — application code goes through a
 *   FormRequest that computes and assigns the slug explicitly so the
 *   user gets a clean 422 on collision / reserved / invalid. Seeders
 *   and console commands bypass FormRequests and rely on this hook.
 * - On update: if `name` changed and the new slug is different, record
 *   the OLD slug in `repo_slug_history` (for 301 redirects) and write
 *   the NEW slug to the model. Does not run any collision check —
 *   collision is the FormRequest's job; the partial unique index is
 *   the last line of defence.
 * - On force-delete: cascade-delete the repo's history rows (the
 *   polymorphic reference has no DB FK, so this is application-level
 *   cleanup). Soft deletes preserve history so undelete works.
 * - On restore (SoftDeletes): check whether another row has taken the
 *   soft-deleted row's slug during the delete window. If so, throw a
 *   ValidationException with a user-facing message so the caller
 *   surfaces a clean 422 instead of a raw SQL unique-violation.
 *
 * NOT handled by this trait:
 * - `getRouteKeyName()` override. R2 rewrites the repo routes with
 *   explicit `{exercise:slug}` / `{bundle:slug}` / etc. route syntax
 *   which sets the binding column on a per-route basis. Overriding the
 *   model's default route key name would silently change the semantics
 *   of the 65+ existing implicit-bound routes in `routes/api.php` and
 *   break every existing feature test before R2 lands. Deferred to R2,
 *   documented in the R1 audit as a deliberate deviation.
 *
 * Models using this trait MUST:
 * - Implement `repoSlugType()` returning a fixed polymorphic
 *   discriminator string ('exercise', 'bundle', 'workout', 'program').
 * - Use the `SoftDeletes` trait (for the `restoring` event and the
 *   `isForceDeleting()` method on the `deleting` event).
 * - Have a `slug` column in their table (added by the R1 migration).
 * - Include 'slug' in `$fillable`.
 */
trait HasSlug
{
    public static function bootHasSlug(): void
    {
        static::creating(function ($model) {
            // If the slug was already set by the calling FormRequest
            // (the normal path), leave it alone. Only auto-generate
            // when the slug is empty — typically from a seeder or
            // direct model create in a test.
            if (empty($model->slug)) {
                $slugger = app(Slugger::class);
                $slug = $slugger->slug((string) ($model->name ?? ''));
                self::guardAgainstInvalidSlug($slugger, $slug, $model);
                $model->slug = $slug;
            }
        });

        static::updating(function ($model) {
            // Only react to `name` changes. Touching `description`,
            // `is_library`, `visibility_type_id`, etc. never changes
            // the slug.
            if (!$model->isDirty('name')) {
                return;
            }

            $slugger = app(Slugger::class);
            $newSlug = $slugger->slug((string) ($model->name ?? ''));
            self::guardAgainstInvalidSlug($slugger, $newSlug, $model);

            // A cosmetic name change (e.g. trailing whitespace, case
            // change that normalises to the same slug) leaves the slug
            // untouched. No history row, no URL change.
            if ($newSlug === $model->slug) {
                return;
            }

            // Record the OLD slug BEFORE the update lands. The model's
            // `slug` attribute is still the old value at this point
            // because we haven't written the new one yet.
            RepoSlugHistory::create([
                'repo_type' => $model->repoSlugType(),
                'repo_id' => $model->id,
                'created_by' => $model->created_by,
                'old_slug' => $model->getOriginal('slug'),
            ]);

            $model->slug = $newSlug;
        });

        static::deleting(function ($model) {
            // Soft-deletes keep history intact so the user can reach
            // the old URL during the window before a hard-delete. Only
            // a force-delete (or a hard-delete on a model that opts
            // out of SoftDeletes, which none of the repo models do)
            // cascades history cleanup.
            if (method_exists($model, 'isForceDeleting') && !$model->isForceDeleting()) {
                return;
            }
            RepoSlugHistory::where('repo_type', $model->repoSlugType())
                ->where('repo_id', $model->id)
                ->delete();
        });

        static::restoring(function ($model) {
            // The partial unique index `WHERE deleted_at IS NULL` lets
            // a soft-deleted row keep its slug without blocking a new
            // row that claims the same slug. On restore, we need to
            // check whether that happened — if so, the restore would
            // fail the partial unique index with a raw SQL error. We
            // detect it here and throw a clean ValidationException so
            // the caller surfaces a 422 with a user-facing message.
            $blocker = static::query()
                ->where('created_by', $model->created_by)
                ->where('slug', $model->slug)
                ->where('id', '!=', $model->id)
                ->exists();

            if ($blocker) {
                throw ValidationException::withMessages([
                    'slug' => [
                        "Cannot restore: another repo is already using the slug '{$model->slug}'."
                        . ' Rename or delete the blocker first.',
                    ],
                ]);
            }
        });
    }

    /**
     * Safety-net assertion. FormRequest validation should have rejected
     * invalid or reserved slugs BEFORE the model reaches the trait's
     * creating/updating hook. If a seeder or console command bypasses
     * validation, we fail loudly with a RuntimeException rather than
     * silently writing a bad slug — the trait is NOT the place to
     * surface user-facing errors.
     */
    private static function guardAgainstInvalidSlug(
        Slugger $slugger,
        string $slug,
        object $model,
    ): void {
        if (!$slugger->isValid($slug) || $slugger->isReserved($slug)) {
            throw new \RuntimeException(
                "Invalid or reserved slug '{$slug}' generated for " . static::class
                . " (name=" . var_export($model->name ?? null, true) . ')'
                . '. Slug validation must run at the FormRequest layer before model save.'
            );
        }
    }

    /**
     * Return the polymorphic repo type discriminator used in
     * repo_slug_history. Implemented by each using model to return a
     * fixed string — e.g. 'exercise' for the Exercise model. Fixed
     * strings (not class basenames) so class renames don't orphan
     * history rows.
     */
    abstract public function repoSlugType(): string;
}
