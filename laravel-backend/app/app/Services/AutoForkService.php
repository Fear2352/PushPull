<?php

namespace App\Services;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\Workout;
use App\Services\Slug\Slugger;
use Illuminate\Contracts\Container\Container;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;

/**
 * Auto-fork dedupe + remap helpers for every cross-owner write path:
 * ForkService's own recursive fork chain (implicit-forking referenced
 * assets when the user forks a bundle/workout/program that contains
 * cross-owner children), the commit-service auto-fork at createCommit
 * time (Phase H.3), and the log + activate auto-fork at store time
 * (Phase H.4).
 *
 * Extracted from ForkService in Phase H.3. ForkService depends on the
 * three commit services to create root commits for fresh forks; if
 * the commit services depended on ForkService directly, the container
 * would hit a construction-time cycle. AutoForkService resolves
 * ForkService lazily from the container at call time, so commit
 * services can inject AutoForkService without closing the loop.
 *
 * Dedupe contract (ratified 2026-04-24):
 *
 * `findOrCreateImplicitFork($source, $userId)` returns the caller's
 * existing fork of the origin (explicit `is_library = true` OR
 * implicit `is_library = false`) if one exists. Otherwise it creates
 * a fresh implicit fork via `ForkService::forkX(..., explicit: false)`.
 * The dedupe key is `(forked_origin_id, created_by)` scoped to
 * non-soft-deleted rows. Applies to every auto-fork surface; the
 * public Fork button is NOT routed through this method — it calls
 * `forkX(..., explicit: true)` directly and keeps "fresh on every
 * click" semantics.
 *
 * Race protection: a partial unique index on each repo table
 * (`<table>_implicit_fork_unique`, scoped to `is_library = false`)
 * enforces the implicit-dedupe invariant at the DB level. If two
 * concurrent auto-fork callers race past the SELECT and both attempt
 * to INSERT, the loser's INSERT raises SQLSTATE 23505 — we catch it,
 * re-read, and return the winner.
 */
class AutoForkService
{
    /**
     * Hard cap on slug-suffix attempts when resolving an implicit-fork
     * slug collision. Mirrors the backfill helper in
     * `2026_04_09_100000_add_slug_to_repo_tables.php`. Beyond this we
     * surface the violation rather than spin.
     */
    private const SLUG_SUFFIX_LIMIT = 9999;

    /**
     * Hard cap on race-loss retries inside the implicit-fork dispatch
     * catch-block. A loser that races past 5 fresh slug picks is most
     * likely a thundering herd; surface the QueryException so the call
     * site can decide how to react.
     */
    private const RACE_RETRY_LIMIT = 5;

    public function __construct(
        private readonly Container $container,
    ) {}

    /**
     * Find-or-create the caller's fork of a cross-owner asset.
     *
     * @template T of Model
     * @param T $source
     * @return T
     */
    public function findOrCreateImplicitFork(Model $source, int $userId): Model
    {
        $this->assertImplicitForkable($source);

        $existing = $this->findExistingFork($source, $userId);
        if ($existing !== null) {
            return $existing;
        }

        // Resolve the slug collision against the user's existing repos
        // (`<table>_created_by_slug_unique`) BEFORE attempting the
        // insert. The HasSlug trait's `creating` hook silently derives
        // `Str::slug($name)` and the partial unique index would 23505
        // whenever the user owns an unrelated same-named repo. The
        // race-loss path below catches the rare case where another
        // process took the slug between our SELECT and INSERT.
        $attempts = 0;
        while (true) {
            $slug = $this->nextImplicitSlug($source, $userId);
            try {
                return $this->createImplicitForkForClass($source, $userId, $slug);
            } catch (QueryException $e) {
                if (!$this->isUniqueViolation($e)) {
                    throw $e;
                }
                // Either (a) `*_implicit_fork_unique` — a concurrent
                // caller created the fork; reuse it. Or (b)
                // `*_created_by_slug_unique` — slug got taken between
                // our SELECT and INSERT; bump and retry.
                $winner = $this->findExistingFork($source, $userId);
                if ($winner !== null) {
                    return $winner;
                }
                if (++$attempts >= self::RACE_RETRY_LIMIT) {
                    throw $e;
                }
            }
        }
    }

    /**
     * Workout-specific find-or-create that preserves the caller's shared
     * `$exerciseForkMap` across multiple implicit workout forks inside
     * the same program-fork or program-commit-create call. The generic
     * `findOrCreateImplicitFork` cannot accept the map by reference
     * without polluting its Model-returning signature.
     *
     * @param array<int, int> &$exerciseForkMap
     */
    public function findOrCreateImplicitForkedWorkout(
        Workout $source,
        int $userId,
        array &$exerciseForkMap,
    ): Workout {
        $existing = $this->findExistingFork($source, $userId);
        if ($existing instanceof Workout) {
            return $existing;
        }

        $attempts = 0;
        while (true) {
            $slug = $this->nextImplicitSlug($source, $userId);
            try {
                return $this->forkService()->forkWorkout(
                    $source,
                    $userId,
                    explicit: false,
                    exerciseForkMap: $exerciseForkMap,
                    slug: $slug,
                );
            } catch (QueryException $e) {
                if (!$this->isUniqueViolation($e)) {
                    throw $e;
                }
                $winner = $this->findExistingFork($source, $userId);
                if ($winner instanceof Workout) {
                    return $winner;
                }
                if (++$attempts >= self::RACE_RETRY_LIMIT) {
                    throw $e;
                }
            }
        }
    }

    /**
     * Build a mapping old_exercise_id → new_exercise_id for every
     * referenced exercise. Owned exercises map to themselves; cross-owner
     * exercises map to the caller's implicit fork (reused if one
     * already exists).
     *
     * @param array<int>       $exerciseIds Referenced exercise IDs
     * @param int              $userId      The forking user
     * @param array<int, int> &$map         Accumulating old_id → new_id map
     */
    public function buildExerciseForkMap(array $exerciseIds, int $userId, array &$map): void
    {
        $exerciseIds = array_values(array_unique($exerciseIds));
        $exerciseIds = array_filter($exerciseIds, fn (int $id) => !isset($map[$id]));

        if (empty($exerciseIds)) {
            return;
        }

        // withTrashed so we can still fork soft-deleted source exercises.
        $exercises = Exercise::withTrashed()
            ->whereIn('id', array_values($exerciseIds))
            ->with('exerciseMuscles')
            ->get();

        foreach ($exercises as $exercise) {
            if ($exercise->created_by === $userId) {
                $map[$exercise->id] = $exercise->id;
            } else {
                $fork = $this->findOrCreateImplicitFork($exercise, $userId);
                $map[$exercise->id] = $fork->id;
            }
        }
    }

    /**
     * Return the caller's existing fork of `$source` (explicit OR
     * implicit, non-soft-deleted), or null. Broadened 2026-04-24 to
     * include explicit forks in the lookup — see class docblock.
     * Ordered by id desc so the deterministic "pick the most recent
     * fork" guarantee from MT-176 edge case (c) is respected when the
     * caller has multiple forks of the same source.
     *
     * @template T of Model
     * @param T $source
     * @return T|null
     */
    private function findExistingFork(Model $source, int $userId): ?Model
    {
        return $source->newQuery()
            ->where('forked_origin_id', $source->id)
            ->where('created_by', $userId)
            ->orderByDesc('id')
            ->first();
    }

    /**
     * Compute a non-colliding slug for an implicit fork of `$source`
     * owned by `$userId`. The visible `name` stays as `$source->name`
     * (the user sees the same display string in both rows); only the
     * URL slug differs (`same-name`, `same-name-2`, …). Suffix counter
     * matches the one-shot backfill helper.
     */
    private function nextImplicitSlug(Model $source, int $userId): string
    {
        $base = app(Slugger::class)->slug((string) ($source->name ?? ''));
        return $this->nextAvailableSlug($base, $source->getTable(), $userId);
    }

    /**
     * Pure SQL-side resolver: walk `<base>`, `<base>-2`, `<base>-3`, …
     * for `(created_by, slug)` pairs in `$table` until a free slug is
     * found. Trims the base to leave headroom for a 5-char suffix
     * within `Slugger::MAX_LENGTH`. Throws `\RuntimeException` on
     * exhaustion (matches the migration backfill helper).
     */
    public function nextAvailableSlug(string $base, string $table, int $userId): string
    {
        if ($base === '') {
            // Defensive — call sites should not pass empty bases.
            // If a caller does (a name like "🔥💪" that Str::slug
            // collapses to ''), fall back to 'repo' so the suffixer
            // has something to walk. Real fixes belong upstream.
            $base = 'repo';
        }

        if (strlen($base) > Slugger::MAX_LENGTH - 5) {
            $base = substr($base, 0, Slugger::MAX_LENGTH - 5);
        }

        $taken = DB::table($table)
            ->where('created_by', $userId)
            ->whereNull('deleted_at')
            ->where(function ($q) use ($base) {
                $q->where('slug', $base)
                    ->orWhere('slug', 'like', $base . '-%');
            })
            ->pluck('slug')
            ->all();

        $taken = array_flip($taken);

        if (!isset($taken[$base])) {
            return $base;
        }

        for ($suffix = 2; $suffix <= self::SLUG_SUFFIX_LIMIT; $suffix++) {
            $candidate = $base . '-' . $suffix;
            if (!isset($taken[$candidate])) {
                return $candidate;
            }
        }

        throw new \RuntimeException(
            "Failed to resolve slug collision for implicit fork on"
            . " {$table} (owner={$userId}): exhausted suffix space with base '{$base}'."
        );
    }

    private function assertImplicitForkable(Model $source): void
    {
        $supported = [Exercise::class, ExerciseBundle::class, Workout::class, Program::class];
        if (!in_array(get_class($source), $supported, true)) {
            throw new \InvalidArgumentException(
                'Cannot implicit-fork model of class ' . get_class($source),
            );
        }
    }

    /**
     * Dispatch to the type-specific fork method with `explicit=false`.
     * Not race-safe on its own — callers must handle unique-violation
     * retries. The `$slug` argument is pre-resolved by
     * `findOrCreateImplicitFork` against the user's existing repos so
     * the partial unique index `<table>_created_by_slug_unique` does
     * not fire on a same-named owned repo.
     */
    private function createImplicitForkForClass(Model $source, int $userId, string $slug): Model
    {
        $forkService = $this->forkService();
        return match (get_class($source)) {
            Exercise::class => $forkService->forkExercise($source, $userId, explicit: false, slug: $slug),
            ExerciseBundle::class => $forkService->forkExerciseBundle($source, $userId, explicit: false, slug: $slug),
            Workout::class => $forkService->forkWorkout($source, $userId, explicit: false, slug: $slug),
            Program::class => $forkService->forkProgram($source, $userId, explicit: false, slug: $slug),
            default => throw new \InvalidArgumentException(
                'Cannot implicit-fork model of class ' . get_class($source),
            ),
        };
    }

    private function isUniqueViolation(QueryException $e): bool
    {
        // Postgres SQLSTATE 23505 = unique_violation.
        return $e->getCode() === '23505';
    }

    /**
     * Lazy ForkService resolution — constructor-injecting ForkService
     * here would close the cycle documented in the class docblock.
     */
    private function forkService(): ForkService
    {
        return $this->container->make(ForkService::class);
    }
}
