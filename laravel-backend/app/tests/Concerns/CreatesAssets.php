<?php

namespace Tests\Concerns;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\User;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use Database\Seeders\LookupSeeder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

/**
 * Test helper trait for creating asset records directly via Eloquent.
 *
 * Tests that need user-owned assets (exercises, bundles, workouts, programs)
 * use these helpers instead of going through the controllers, which would
 * pull in the full VCS engine for every test row. The helpers create the
 * minimum viable record so list/show/visibility tests can focus on the
 * route under test rather than the create flow.
 *
 * Always call `$this->seedLookups()` first — visibility_type_id is a
 * foreign key into the lookup table.
 */
trait CreatesAssets
{
    /**
     * Monotonic counter used to disambiguate default asset names when
     * a test creates multiple assets under the same owner without
     * passing explicit names. Required because the R1 repo-slug
     * rework installs `UNIQUE(created_by, slug) WHERE deleted_at IS
     * NULL` on all four repo tables — a repeated default name under
     * the same owner would otherwise violate the partial unique
     * index. Tests that want a specific name continue to pass one
     * explicitly.
     */
    private static int $autoAssetNameSeq = 0;

    private static function nextAutoName(string $prefix): string
    {
        return $prefix . ' ' . (++self::$autoAssetNameSeq);
    }

    protected function seedLookups(): void
    {
        $this->seed(LookupSeeder::class);
    }

    /**
     * Return the full API URL path for a repo model under the new
     * `/users/{username}/{type}/{slug}` shape introduced by the R2
     * repo-slug rework. Used by tests to replace the old
     * `/exercises/{$id}` template literals.
     *
     * @param Model $model An Exercise, ExerciseBundle, Workout, or
     *                     Program instance with `creator` accessible
     *                     (loaded eagerly or lazy-loadable).
     * @param string $suffix Sub-path to append (e.g. '/muscles',
     *                       '/fork', '/commits/5'). Must include the
     *                       leading slash.
     */
    protected function repoUrl(Model $model, string $suffix = ''): string
    {
        $segment = match (true) {
            $model instanceof Exercise => 'exercises',
            $model instanceof ExerciseBundle => 'exercise-bundles',
            $model instanceof Workout => 'workouts',
            $model instanceof Program => 'programs',
            default => throw new \InvalidArgumentException(
                'repoUrl() expects a repo model (Exercise, ExerciseBundle, Workout, Program); got '
                . $model::class
            ),
        };

        // Prefer the already-loaded `creator` relation to avoid a
        // per-call query when the test has set $model->creator
        // manually. Otherwise resolve by created_by.
        $username = $model->relationLoaded('creator') && $model->creator
            ? $model->creator->username
            : User::whereKey($model->created_by)->value('username');

        return "/users/{$username}/{$segment}/{$model->slug}{$suffix}";
    }

    /**
     * Shorthand for the "create repo under authenticated user"
     * endpoints — expands to `/users/{$owner->username}/{segment}`.
     */
    protected function repoCollectionUrl(User $owner, string $type): string
    {
        $segment = match ($type) {
            'exercise' => 'exercises',
            'bundle', 'exercise-bundle' => 'exercise-bundles',
            'workout' => 'workouts',
            'program' => 'programs',
            default => throw new \InvalidArgumentException("Unknown repo type '{$type}'"),
        };
        return "/users/{$owner->username}/{$segment}";
    }

    /**
     * Repo collection URL for the currently-authed user. Used by
     * tests that previously posted to `/exercises` etc. — after the
     * R2 repo-slug rework those routes are nested under the owner's
     * username, so the URL has to know who's acting.
     *
     * Requires `actingAs(...)` to have been called first; otherwise
     * throws with a clear message so mass-rewritten tests fail fast
     * instead of producing a 401 or 405.
     */
    protected function authedRepoCollectionUrl(string $type): string
    {
        /** @var \App\Models\User|null $user */
        $user = auth()->user();
        if (!$user instanceof User) {
            throw new \RuntimeException(
                'authedRepoCollectionUrl() requires $this->actingAs(...) to be called first.'
            );
        }
        return $this->repoCollectionUrl($user, $type);
    }

    protected function visibilityId(string $name): int
    {
        return VisibilityType::where('name', $name)->firstOrFail()->id;
    }

    /**
     * Return the first atomic muscle that belongs to the given
     * muscle group (by English `name`). Tests that previously did
     * `Muscle::where('name', 'Chest')->first()` (pre-muscle-hierarchy
     * rework) should call this helper so the test continues to mean
     * "a muscle representative of the Chest group" — the actual row
     * returned is the first atomic muscle under that group by
     * `sort_order`.
     */
    protected function muscleForGroup(string $groupName): Muscle
    {
        $group = MuscleGroup::where('name', $groupName)->firstOrFail();
        return Muscle::where('muscle_group_id', $group->id)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->firstOrFail();
    }

    protected function makeExercise(
        User $owner,
        string $visibility = 'public',
        bool $isLibrary = true,
        ?string $name = null,
        ?string $description = 'Compound chest exercise.',
    ): Exercise {
        return Exercise::create([
            'name' => $name ?? self::nextAutoName('Bench Press'),
            'description' => $description,
            'created_by' => $owner->id,
            'visibility_type_id' => $this->visibilityId($visibility),
            'is_library' => $isLibrary,
        ]);
    }

    protected function makeBundle(
        User $owner,
        string $visibility = 'public',
        bool $isLibrary = true,
        ?string $name = null,
        ?string $description = 'Bench, shoulder press, dips.',
    ): ExerciseBundle {
        return ExerciseBundle::create([
            'name' => $name ?? self::nextAutoName('Push Day Bundle'),
            'description' => $description,
            'created_by' => $owner->id,
            'visibility_type_id' => $this->visibilityId($visibility),
            'is_library' => $isLibrary,
        ]);
    }

    protected function makeWorkout(
        User $owner,
        string $visibility = 'public',
        bool $isLibrary = true,
        ?string $name = null,
        ?string $description = 'Full chest and shoulder session.',
    ): Workout {
        return Workout::create([
            'name' => $name ?? self::nextAutoName('Push Day Workout'),
            'description' => $description,
            'created_by' => $owner->id,
            'visibility_type_id' => $this->visibilityId($visibility),
            'is_library' => $isLibrary,
        ]);
    }

    protected function makeProgram(
        User $owner,
        string $visibility = 'public',
        bool $isLibrary = true,
        ?string $name = null,
        ?string $description = 'Push, pull, legs split.',
    ): Program {
        return Program::create([
            'name' => $name ?? self::nextAutoName('PPL Program'),
            'description' => $description,
            'created_by' => $owner->id,
            'visibility_type_id' => $this->visibilityId($visibility),
            'is_library' => $isLibrary,
        ]);
    }

    // ── Commit helpers ──────────────────────────────────────────────────
    //
    // Most non-VCS feature tests (exports, workout logs, active programs)
    // need at least one commit on a bundle/workout/program to satisfy FK
    // constraints, but do NOT care about the block tree / day list /
    // exercise snapshot content. These helpers create a minimal "empty"
    // root commit — no parent, no merge parent, no child items — using a
    // random hash so multiple commits in the same test don't collide on
    // the unique (repo_id, hash) index.
    //
    // Tests that exercise the actual VCS engine (commit diff/merge/squash)
    // must NOT use these helpers — they need real content and should go
    // through the commit services.

    protected function makeBundleCommit(
        ExerciseBundle $bundle,
        ?User $creator = null,
        string $name = 'Initial commit',
        string $message = 'Initial commit.',
    ): ExerciseBundleCommit {
        return ExerciseBundleCommit::create([
            'name' => $name,
            'message' => $message,
            'created_by' => $creator?->id ?? $bundle->created_by,
            'exercise_bundle_id' => $bundle->id,
            'hash' => hash('sha256', 'eb|' . $bundle->id . '|' . Str::uuid()),
        ]);
    }

    protected function makeWorkoutCommit(
        Workout $workout,
        ?User $creator = null,
        string $name = 'Initial commit',
        string $message = 'Initial commit.',
    ): WorkoutCommit {
        return WorkoutCommit::create([
            'name' => $name,
            'message' => $message,
            'created_by' => $creator?->id ?? $workout->created_by,
            'workout_id' => $workout->id,
            'hash' => hash('sha256', 'wo|' . $workout->id . '|' . Str::uuid()),
        ]);
    }

    protected function makeProgramCommit(
        Program $program,
        ?User $creator = null,
        string $name = 'Initial commit',
        string $message = 'Initial commit.',
    ): ProgramCommit {
        return ProgramCommit::create([
            'name' => $name,
            'message' => $message,
            'created_by' => $creator?->id ?? $program->created_by,
            'program_id' => $program->id,
            'hash' => hash('sha256', 'pr|' . $program->id . '|' . Str::uuid()),
        ]);
    }
}
