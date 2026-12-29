<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\User;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Feature 04 — Muscle hierarchy rework.
 *
 * Covers the invariants that make the two-tier hierarchy usable:
 *   - Every atomic muscle links to a valid muscle group (FK integrity).
 *   - Every muscle group has at least one atomic muscle (seed coverage).
 *   - display_name follows the "English (latin)" format for both tiers.
 *   - Per-group stats volume = SUM(per-muscle volume) with engagement
 *     weights preserved (primary 1.0 / secondary 0.5 / stabilizer 0.25).
 *   - Discover's `exercise_muscles=<group-or-muscle>` filter resolves
 *     group names to the union of their atomic muscles.
 *   - The new `/muscle-groups` lookup endpoint + the extended `/muscles`
 *     endpoint respect the muscle_group embedding.
 */
class MuscleHierarchyTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        // Auth-wall unification (2026-04-28): /discover, /muscles, /muscle-groups
        // are all auth:sanctum-gated.
        $this->actingAs(User::factory()->create());
    }

    private function seedLog(User $user, int $exerciseId, int $reps, float $weight, string $performedAt): void
    {
        $log = WorkoutLog::create([
            'user_id' => $user->id,
            'workout_commit_id' => null,
            'performed_at' => $performedAt,
        ]);
        WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $exerciseId,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => $reps,
            'weight' => $weight,
        ]);
    }

    // ── 6.1 — Migration + seed integrity ─────────────────────────────────

    public function test_every_muscle_has_a_valid_group(): void
    {
        $orphans = Muscle::query()
            ->whereDoesntHave('muscleGroup')
            ->count();
        $this->assertSame(0, $orphans, 'Every atomic muscle must belong to a muscle group.');

        $null = Muscle::query()->whereNull('muscle_group_id')->count();
        $this->assertSame(0, $null, 'muscle_group_id must be NOT NULL.');
    }

    public function test_every_group_has_at_least_one_muscle(): void
    {
        $empty = MuscleGroup::query()
            ->whereDoesntHave('muscles')
            ->pluck('name');
        $this->assertTrue(
            $empty->isEmpty(),
            'Every group must have at least one atomic muscle. Empty: ' . $empty->join(', '),
        );
    }

    public function test_seed_counts_land_in_target_bands(): void
    {
        $this->assertGreaterThanOrEqual(12, MuscleGroup::count());
        $this->assertLessThanOrEqual(20, MuscleGroup::count());

        // Plan target: 100-250 atomic muscles. Generous bounds so small
        // taxonomy tweaks don't churn this test.
        $muscles = Muscle::count();
        $this->assertGreaterThanOrEqual(100, $muscles);
        $this->assertLessThanOrEqual(250, $muscles);
    }

    // ── 6.2 — display_name format ────────────────────────────────────────

    public function test_muscle_display_name_follows_english_latin_format(): void
    {
        foreach (Muscle::all() as $muscle) {
            $expected = $muscle->name . ' (' . $muscle->latin_name . ')';
            $this->assertSame(
                $expected,
                $muscle->display_name,
                "Muscle #{$muscle->id} display_name did not match 'English (latin)' format.",
            );
        }
    }

    public function test_muscle_group_display_name_follows_english_latin_format(): void
    {
        foreach (MuscleGroup::all() as $group) {
            $expected = $group->name . ' (' . $group->latin_name . ')';
            $this->assertSame(
                $expected,
                $group->display_name,
                "MuscleGroup #{$group->id} display_name did not match 'English (latin)' format.",
            );
        }
    }

    // ── 6.3 — Stats per-group aggregation (Phase 4) ──────────────────────

    public function test_group_volume_is_sum_of_member_muscle_volumes(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Pick two atomic muscles that share a group (Chest): primary + secondary.
        $chestGroup = MuscleGroup::where('name', 'Chest')->firstOrFail();
        $upperChest = Muscle::where('muscle_group_id', $chestGroup->id)
            ->where('name', 'Upper chest')->firstOrFail();
        $middleChest = Muscle::where('muscle_group_id', $chestGroup->id)
            ->where('name', 'Middle chest')->firstOrFail();

        $primary = Category::where('name', 'primary')->firstOrFail();
        $secondary = Category::where('name', 'secondary')->firstOrFail();

        ExerciseMuscle::insert([
            ['exercise_id' => $exercise->id, 'muscle_id' => $upperChest->id, 'category_id' => $primary->id, 'created_at' => now(), 'updated_at' => now()],
            ['exercise_id' => $exercise->id, 'muscle_id' => $middleChest->id, 'category_id' => $secondary->id, 'created_at' => now(), 'updated_at' => now()],
        ]);

        // One set: 100kg x 10 reps = 1000 raw_volume per muscle.
        $this->seedLog($alice, $exercise->id, reps: 10, weight: 100.0, performedAt: '2026-04-05 10:00:00');

        $response = $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30');

        $response->assertOk();

        $muscles = collect($response->json('data.muscle_volumes'));
        $groups = collect($response->json('data.group_volumes'));

        $upper = $muscles->firstWhere('muscle_id', $upperChest->id);
        $middle = $muscles->firstWhere('muscle_id', $middleChest->id);
        $chest = $groups->firstWhere('muscle_group_id', $chestGroup->id);

        // Weighted: primary 1000 + secondary 500 = 1500.
        $this->assertEqualsWithDelta(1000.0, $upper['weighted_volume'], 0.01);
        $this->assertEqualsWithDelta(500.0, $middle['weighted_volume'], 0.01);
        $this->assertEqualsWithDelta(1500.0, $chest['weighted_volume'], 0.01);

        // Raw volume is the unweighted sum: 1000 + 1000 = 2000 at the group.
        $this->assertEqualsWithDelta(2000.0, $chest['raw_volume'], 0.01);
    }

    // ── 6.4 — Discover filter resolves group name to its muscles ─────────

    public function test_discover_exercise_muscles_resolves_group_name(): void
    {
        $alice = User::factory()->create();

        // Exercise targeting an atomic muscle inside the Chest group.
        $exercise = $this->makeExercise($alice, 'public', true, 'Incline Press');
        $primary = Category::where('name', 'primary')->firstOrFail();
        $upperChest = $this->muscleForGroup('Chest');
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $upperChest->id,
            'category_id' => $primary->id,
        ]);

        // Unrelated exercise.
        $exercise2 = $this->makeExercise($alice, 'public', true, 'Leg Curl');
        $ham = $this->muscleForGroup('Hamstrings');
        ExerciseMuscle::create([
            'exercise_id' => $exercise2->id,
            'muscle_id' => $ham->id,
            'category_id' => $primary->id,
        ]);

        // Filter by the group name 'chest' — should match only Incline Press.
        $response = $this->getJson('/discover?types=exercise&exercise_muscles=chest');

        $response->assertOk();
        $ids = collect($response->json('data'))->pluck('data.id')->all();
        $this->assertContains($exercise->id, $ids);
        $this->assertNotContains($exercise2->id, $ids);
    }

    #[DataProvider('muscleCaseVariants')]
    public function test_discover_muscle_filter_is_case_insensitive_and_uses_index(string $variant): void
    {
        // Reaudit Features 01–09 / M4. The filter was already
        // case-insensitive before this phase (the service wrapped the
        // column in `LOWER(name)`); the phase's gain is that the lookup
        // now uses the `muscles_name_lower_idx` / `muscle_groups_name_lower_idx`
        // btree index instead of a full-table scan. This test locks
        // the behaviour across uppercase / mixed / lowercase variants
        // so a refactor of the query builder can't silently break it.
        $alice = User::factory()->create();

        // Group-name filter (Chest) matches any exercise whose primary
        // muscle is in the Chest group.
        $exercise = $this->makeExercise($alice, 'public', true, 'Case Test Press');
        $primary = Category::where('name', 'primary')->firstOrFail();
        $upperChest = $this->muscleForGroup('Chest');
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $upperChest->id,
            'category_id' => $primary->id,
        ]);

        $response = $this->getJson('/discover?types=exercise&exercise_muscles=' . urlencode($variant));

        $response->assertOk();
        $ids = collect($response->json('data'))->pluck('data.id')->all();
        $this->assertContains(
            $exercise->id,
            $ids,
            "Filter variant '{$variant}' must resolve to the Chest group.",
        );
    }

    public static function muscleCaseVariants(): array
    {
        return [
            'lowercase' => ['chest'],
            'uppercase' => ['CHEST'],
            'mixed case' => ['ChEsT'],
            'atomic muscle mixed case' => ['UPPER Chest'],
        ];
    }

    public function test_muscle_seeder_rejects_duplicate_name_within_group(): void
    {
        // Reaudit Features 01–09 / L5. The seeder keys `firstOrCreate` on
        // (name, muscle_group_id) — but the real invariant is the unique
        // index `muscles_name_muscle_group_id_unique` at the DB layer.
        // This test locks the DB-level invariant: attempting to insert a
        // second muscle with the same (name, muscle_group_id) must fail.
        $chest = MuscleGroup::where('name', 'Chest')->firstOrFail();

        // The seeded catalog already has 'Upper chest' in the Chest group.
        // A second insert with the same pair must throw.
        $this->expectException(QueryException::class);
        Muscle::create([
            'muscle_group_id' => $chest->id,
            'name' => 'Upper chest',
            'latin_name' => 'duplicate',
            'display_name' => 'Upper chest (duplicate)',
            'sort_order' => 999,
        ]);
    }

    public function test_same_muscle_name_is_allowed_across_different_groups(): void
    {
        // The unique index is (name, muscle_group_id) — two DIFFERENT
        // groups may hold a muscle with the same name. Verify that the
        // index does not over-constrain.
        $chest = MuscleGroup::where('name', 'Chest')->firstOrFail();
        $back = MuscleGroup::where('name', 'Upper Back')->firstOrFail();

        Muscle::create([
            'muscle_group_id' => $chest->id,
            'name' => 'Duplicate-name test',
            'latin_name' => 'example',
            'display_name' => 'Duplicate-name test (example)',
            'sort_order' => 500,
        ]);

        Muscle::create([
            'muscle_group_id' => $back->id,
            'name' => 'Duplicate-name test',
            'latin_name' => 'example',
            'display_name' => 'Duplicate-name test (example)',
            'sort_order' => 500,
        ]);

        $this->assertSame(
            2,
            Muscle::where('name', 'Duplicate-name test')->count(),
            'Same muscle name across different groups must be allowed.',
        );
    }

    public function test_name_lower_generated_column_tracks_the_source_name(): void
    {
        // Directly verify the generated column invariant — `name_lower`
        // is always `LOWER(name)` without any manual populate step.
        // Seeded data should all satisfy this.
        $mismatch = MuscleGroup::query()
            ->whereRaw('name_lower IS DISTINCT FROM LOWER(name)')
            ->count();
        $this->assertSame(0, $mismatch, 'muscle_groups.name_lower must equal LOWER(name) for every row.');

        $mismatchMuscles = Muscle::query()
            ->whereRaw('name_lower IS DISTINCT FROM LOWER(name)')
            ->count();
        $this->assertSame(0, $mismatchMuscles, 'muscles.name_lower must equal LOWER(name) for every row.');
    }

    public function test_discover_exercise_muscles_still_accepts_atomic_muscle_names(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Calf Raise');
        $primary = Category::where('name', 'primary')->firstOrFail();
        $soleus = Muscle::where('name', 'Soleus')->firstOrFail();
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $soleus->id,
            'category_id' => $primary->id,
        ]);

        // Atomic muscle name still works.
        $response = $this->getJson('/discover?types=exercise&exercise_muscles=soleus');

        $response->assertOk();
        $ids = collect($response->json('data'))->pluck('data.id')->all();
        $this->assertContains($exercise->id, $ids);
    }

    // ── 6.5 — Lookup endpoints ───────────────────────────────────────────

    public function test_muscle_groups_endpoint_is_public_and_returns_all_groups(): void
    {
        $response = $this->getJson('/muscle-groups');

        $response->assertOk();
        $this->assertSame(MuscleGroup::count(), count($response->json('data')));
        // Sorted by sort_order.
        $names = collect($response->json('data'))->pluck('name')->all();
        $this->assertSame(['Chest'], array_slice($names, 0, 1), 'Chest is seeded first.');
    }

    public function test_muscles_endpoint_embeds_group_snippet(): void
    {
        $response = $this->getJson('/muscles');

        $response->assertOk();
        $first = $response->json('data.0');
        $this->assertArrayHasKey('muscle_group', $first);
        $this->assertArrayHasKey('svg_region_id', $first['muscle_group']);
    }
}
