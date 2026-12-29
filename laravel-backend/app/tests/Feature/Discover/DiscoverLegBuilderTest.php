<?php

namespace Tests\Feature\Discover;

use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use App\Models\VisibilityType;
use App\Services\Discover\DiscoverFilters;
use App\Services\Discover\DiscoverLegBuilder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Integration tests for {@see DiscoverLegBuilder}.
 *
 * Each leg returns an Eloquent Builder instance which this suite
 * executes against the real test database. Assertions are made on the
 * returned row collections rather than raw SQL strings so the tests
 * lock in behaviour, not implementation.
 */
class DiscoverLegBuilderTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    private function publicId(): int
    {
        return VisibilityType::where('name', 'public')->value('id');
    }

    private function filters(array $overrides = []): DiscoverFilters
    {
        return new DiscoverFilters(
            types: $overrides['types'] ?? ['exercise', 'bundle', 'workout', 'program'],
            search: $overrides['search'] ?? null,
            userId: $overrides['userId'] ?? null,
            sort: $overrides['sort'] ?? 'newest',
            isForked: $overrides['isForked'] ?? null,
            isStarred: $overrides['isStarred'] ?? null,
            createdAfter: $overrides['createdAfter'] ?? null,
            createdBefore: $overrides['createdBefore'] ?? null,
            exerciseMuscleIds: $overrides['exerciseMuscleIds'] ?? [],
            exerciseCategoryIds: $overrides['exerciseCategoryIds'] ?? [],
            perPage: $overrides['perPage'] ?? 20,
        );
    }

    private function builder(DiscoverFilters $filters, ?int $authUserId = null): DiscoverLegBuilder
    {
        return new DiscoverLegBuilder($filters, $this->publicId(), $authUserId);
    }

    // ── Visibility scoping ───────────────────────────────────────────────

    public function test_exercise_leg_only_returns_public_exercises(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Bench');
        $this->makeExercise($alice, 'private', true, 'Private Bench');
        $this->makeExercise($alice, 'unlisted', true, 'Unlisted Bench');

        $rows = $this->builder($this->filters())->exerciseLeg()->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Public Bench', $rows->first()->name);
    }

    public function test_bundle_leg_only_returns_public_bundles(): void
    {
        $alice = User::factory()->create();
        $this->makeBundle($alice, 'public', true, 'Public Bundle');
        $this->makeBundle($alice, 'private', true, 'Private Bundle');

        $rows = $this->builder($this->filters())->bundleLeg()->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Public Bundle', $rows->first()->name);
    }

    public function test_workout_leg_only_returns_public_workouts(): void
    {
        $alice = User::factory()->create();
        $this->makeWorkout($alice, 'public', true, 'Public W');
        $this->makeWorkout($alice, 'private', true, 'Private W');

        $rows = $this->builder($this->filters())->workoutLeg()->get();

        $this->assertCount(1, $rows);
    }

    public function test_program_leg_only_returns_public_programs(): void
    {
        $alice = User::factory()->create();
        $this->makeProgram($alice, 'public', true, 'Public P');
        $this->makeProgram($alice, 'private', true, 'Private P');

        $rows = $this->builder($this->filters())->programLeg()->get();

        $this->assertCount(1, $rows);
    }

    // ── Search filter (ILIKE) ────────────────────────────────────────────

    public function test_search_filter_applies_across_legs(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press');
        $this->makeExercise($alice, 'public', true, 'Squat');
        $this->makeBundle($alice, 'public', true, 'Press Bundle');
        $this->makeWorkout($alice, 'public', true, 'Overhead Press Day');

        $builder = $this->builder($this->filters(['search' => 'press']));

        $this->assertCount(1, $builder->exerciseLeg()->get());
        $this->assertCount(1, $builder->bundleLeg()->get());
        $this->assertCount(1, $builder->workoutLeg()->get());
        $this->assertCount(0, $builder->programLeg()->get());
    }

    public function test_search_is_case_insensitive(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press');

        $rows = $this->builder($this->filters(['search' => 'BENCH']))->exerciseLeg()->get();

        $this->assertCount(1, $rows);
    }

    // ── User filter (created_by) ─────────────────────────────────────────

    public function test_user_filter_applies_across_legs(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Alice Ex');
        $this->makeExercise($bob, 'public', true, 'Bob Ex');
        $this->makeWorkout($alice, 'public', true, 'Alice W');

        $builder = $this->builder($this->filters(['userId' => $alice->id]));

        $this->assertCount(1, $builder->exerciseLeg()->get());
        $this->assertCount(1, $builder->workoutLeg()->get());
    }

    // ── is_forked filter ─────────────────────────────────────────────────

    public function test_is_forked_true_returns_only_forks(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public', true, 'Original');
        $fork = Exercise::create([
            'name' => 'Forked Copy',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'forked_origin_id' => $original->id,
            'is_library' => true,
        ]);

        $rows = $this->builder($this->filters(['isForked' => true]))->exerciseLeg()->get();

        $this->assertCount(1, $rows);
        $this->assertSame($fork->id, $rows->first()->id);
    }

    public function test_is_forked_false_returns_only_originals(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Original');
        Exercise::create([
            'name' => 'Forked Copy',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'is_library' => true,
        ]);

        $rows = $this->builder($this->filters(['isForked' => false]))->exerciseLeg()->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Original', $rows->first()->name);
    }

    // ── is_starred filter ────────────────────────────────────────────────

    public function test_is_starred_unauthenticated_returns_empty_set(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');

        // No auth user passed in.
        $rows = $this->builder($this->filters(['isStarred' => true]))->exerciseLeg()->get();

        $this->assertCount(0, $rows);
    }

    public function test_is_starred_true_authenticated_returns_only_starred(): void
    {
        $alice = User::factory()->create();
        $starred = $this->makeExercise($alice, 'public', true, 'Starred');
        $this->makeExercise($alice, 'public', true, 'Not Starred');

        $starred->stars()->create(['user_id' => $alice->id]);

        $rows = $this->builder($this->filters(['isStarred' => true]), $alice->id)
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame($starred->id, $rows->first()->id);
    }

    public function test_is_starred_false_authenticated_returns_only_not_starred(): void
    {
        $alice = User::factory()->create();
        $starred = $this->makeExercise($alice, 'public', true, 'Starred');
        $notStarred = $this->makeExercise($alice, 'public', true, 'Not Starred');

        $starred->stars()->create(['user_id' => $alice->id]);

        $rows = $this->builder($this->filters(['isStarred' => false]), $alice->id)
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame($notStarred->id, $rows->first()->id);
    }

    // ── Date range filters ──────────────────────────────────────────────

    public function test_created_after_is_inclusive_lower_bound(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $old->created_at = '2026-01-01 00:00:00';
        $old->save();
        $new = $this->makeExercise($alice, 'public', true, 'Recent');
        $new->created_at = '2026-04-09 00:00:00';
        $new->save();

        $rows = $this->builder($this->filters(['createdAfter' => '2026-04-09']))
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Recent', $rows->first()->name);
    }

    public function test_created_before_is_inclusive_upper_bound(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $old->created_at = '2026-01-01 00:00:00';
        $old->save();
        $new = $this->makeExercise($alice, 'public', true, 'Recent');
        $new->created_at = '2026-04-09 00:00:00';
        $new->save();

        $rows = $this->builder($this->filters(['createdBefore' => '2026-01-01']))
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Old', $rows->first()->name);
    }

    // ── Exercise-only: muscle + category filters ────────────────────────

    public function test_exercise_muscles_filter_limits_to_matching_exercises(): void
    {
        $alice = User::factory()->create();
        $chestEx = $this->makeExercise($alice, 'public', true, 'Bench');
        $legEx = $this->makeExercise($alice, 'public', true, 'Squat');

        $chest = $this->muscleForGroup('Chest');
        $quads = $this->muscleForGroup('Quads');
        $primary = Category::where('name', 'primary')->first();

        ExerciseMuscle::create(['exercise_id' => $chestEx->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $legEx->id, 'muscle_id' => $quads->id, 'category_id' => $primary->id]);

        $rows = $this->builder($this->filters(['exerciseMuscleIds' => [$chest->id]]))
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Bench', $rows->first()->name);
    }

    public function test_exercise_categories_filter_limits_to_matching_exercises(): void
    {
        $alice = User::factory()->create();
        $primaryEx = $this->makeExercise($alice, 'public', true, 'Bench');
        $secondaryEx = $this->makeExercise($alice, 'public', true, 'Fly');

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        $secondary = Category::where('name', 'secondary')->first();

        ExerciseMuscle::create(['exercise_id' => $primaryEx->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $secondaryEx->id, 'muscle_id' => $chest->id, 'category_id' => $secondary->id]);

        $rows = $this->builder($this->filters(['exerciseCategoryIds' => [$primary->id]]))
            ->exerciseLeg()
            ->get();

        $this->assertCount(1, $rows);
        $this->assertSame('Bench', $rows->first()->name);
    }

    public function test_muscle_filter_does_not_affect_non_exercise_legs(): void
    {
        $alice = User::factory()->create();
        $this->makeBundle($alice, 'public', true, 'Bundle');
        $this->makeWorkout($alice, 'public', true, 'Workout');
        $this->makeProgram($alice, 'public', true, 'Program');

        $builder = $this->builder($this->filters(['exerciseMuscleIds' => [999]]));

        $this->assertCount(1, $builder->bundleLeg()->get());
        $this->assertCount(1, $builder->workoutLeg()->get());
        $this->assertCount(1, $builder->programLeg()->get());
    }

    // ── Projections ──────────────────────────────────────────────────────

    public function test_stars_count_and_forks_count_are_projected_on_every_leg(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true);
        $bundle = $this->makeBundle($alice, 'public', true);
        $workout = $this->makeWorkout($alice, 'public', true);
        $program = $this->makeProgram($alice, 'public', true);

        $ex->stars()->create(['user_id' => $alice->id]);

        $builder = $this->builder($this->filters());

        foreach (['exerciseLeg', 'bundleLeg', 'workoutLeg', 'programLeg'] as $method) {
            $row = $builder->{$method}()->first();
            $this->assertNotNull($row, "Leg `{$method}` returned no rows.");
            $this->assertNotNull($row->stars_count, "Leg `{$method}` missing stars_count.");
            $this->assertNotNull($row->forks_count, "Leg `{$method}` missing forks_count.");
        }
    }

    public function test_is_starred_is_projected_when_authenticated(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true);
        $ex->stars()->create(['user_id' => $alice->id]);

        $row = $this->builder($this->filters(), $alice->id)->exerciseLeg()->first();

        $this->assertTrue((bool) $row->is_starred);
    }

    public function test_is_starred_is_not_projected_when_unauthenticated(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $row = $this->builder($this->filters(), null)->exerciseLeg()->first();

        // Unauth: `is_starred` is never added as a column, not even as false.
        $this->assertNull($row->is_starred);
    }

    // ── legFor() dispatch ────────────────────────────────────────────────

    public function test_leg_for_dispatches_to_correct_method(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'E');
        $this->makeBundle($alice, 'public', true, 'B');
        $this->makeWorkout($alice, 'public', true, 'W');
        $this->makeProgram($alice, 'public', true, 'P');

        $builder = $this->builder($this->filters());

        $this->assertSame('E', $builder->legFor('exercise')->first()->name);
        $this->assertSame('B', $builder->legFor('bundle')->first()->name);
        $this->assertSame('W', $builder->legFor('workout')->first()->name);
        $this->assertSame('P', $builder->legFor('program')->first()->name);
    }

    public function test_leg_for_throws_on_unknown_type(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->builder($this->filters())->legFor('log');
    }
}
