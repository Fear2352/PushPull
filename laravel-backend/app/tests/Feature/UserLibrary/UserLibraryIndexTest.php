<?php

namespace Tests\Feature\UserLibrary;

use App\Models\Muscle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Feature coverage for `GET /library` — the unified authed library
 * index introduced by the 2026-04-24 library + filter rework (Phase A).
 *
 * Replaces the 4 per-type own-index tests (ExerciseCrudTest::test_index_*
 * + BundleCrudTest / WorkoutCrudTest / ProgramCrudTest index tests +
 * LibraryIndexFiltersTest) that were retired alongside the 4 stale
 * `GET /{type}` routes.
 *
 * What this suite pins:
 *   - Envelope: canonical Laravel API paginator `{data, links, meta}`.
 *   - Per-item discriminated-union shape: `{type, data: {...}}`.
 *   - Creator scope — every leg filters by `created_by = authUser`.
 *   - Every filter individually + combined.
 *   - Pagination: `per_page`, `page`, clamps, last-page remainder.
 *   - Visibility semantics (viewer sees their own private + unlisted
 *     + public; never sees another user's private rows even with
 *     visibility narrowed).
 *   - Unauthenticated request returns 401.
 */
class UserLibraryIndexTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    // ── envelope + baseline ────────────────────────────────────────────

    public function test_baseline_happy_path_returns_all_four_types(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeWorkout($alice, 'public', true, 'Push Workout');
        $this->makeProgram($alice, 'public', true, 'PPL');

        $response = $this->actingAs($alice)->getJson('/library');
        $response->assertOk();

        // Envelope contract — the same pin enforced in
        // PaginatedEnvelopeContractTest, re-asserted here because
        // the rest of this suite relies on `meta.total` etc.
        $response->assertJsonStructure([
            'data' => [
                '*' => ['type', 'data' => ['id']],
            ],
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'from', 'last_page', 'path', 'per_page', 'to', 'total'],
        ]);

        $this->assertSame(4, $response->json('meta.total'));
        $this->assertSame(4, count($response->json('data')));

        $types = collect($response->json('data'))->pluck('type')->all();
        $this->assertContains('exercise', $types);
        $this->assertContains('bundle', $types);
        $this->assertContains('workout', $types);
        $this->assertContains('program', $types);
    }

    public function test_unauthenticated_returns_401(): void
    {
        $this->getJson('/library')->assertStatus(401);
    }

    public function test_empty_library_still_returns_paginated_envelope(): void
    {
        $alice = User::factory()->create();
        $response = $this->actingAs($alice)->getJson('/library');
        $response->assertOk();
        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
    }

    // ── pagination ─────────────────────────────────────────────────────

    public function test_per_page_respected_and_default_is_20(): void
    {
        $alice = User::factory()->create();
        for ($i = 0; $i < 5; $i++) {
            $this->makeExercise($alice, 'public', true, "Exercise {$i}");
        }

        $default = $this->actingAs($alice)->getJson('/library');
        $default->assertOk();
        $this->assertSame(20, $default->json('meta.per_page'));
        $this->assertSame(5, $default->json('meta.total'));

        $small = $this->actingAs($alice)->getJson('/library?per_page=2');
        $small->assertOk();
        $this->assertSame(2, $small->json('meta.per_page'));
        $this->assertSame(2, count($small->json('data')));
        $this->assertSame(3, $small->json('meta.last_page'));
    }

    public function test_per_page_above_100_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->actingAs($alice)
            ->getJson('/library?per_page=200')
            ->assertStatus(422)
            ->assertJsonValidationErrors('per_page');
    }

    public function test_page_2_offsets_correctly_and_last_page_returns_remainder(): void
    {
        $alice = User::factory()->create();
        // 5 exercises, per_page=2 → page 1 = 2, page 2 = 2, page 3 = 1.
        for ($i = 0; $i < 5; $i++) {
            $this->makeExercise($alice, 'public', true, "Exercise {$i}");
        }

        $p2 = $this->actingAs($alice)->getJson('/library?per_page=2&page=2');
        $p2->assertOk();
        $this->assertSame(2, count($p2->json('data')));
        $this->assertSame(2, $p2->json('meta.current_page'));

        $p3 = $this->actingAs($alice)->getJson('/library?per_page=2&page=3');
        $p3->assertOk();
        $this->assertSame(1, count($p3->json('data')));
        $this->assertSame(3, $p3->json('meta.current_page'));
    }

    // ── creator scope (access control) ─────────────────────────────────

    public function test_does_not_return_other_users_exercises(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Alice Bench');
        $this->makeExercise($bob, 'public', true, 'Bob Squat');

        $response = $this->actingAs($alice)->getJson('/library');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertContains('Alice Bench', $names);
        $this->assertNotContains('Bob Squat', $names);
    }

    public function test_does_not_return_other_users_bundles_even_when_public(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeBundle($alice, 'public', true, 'Alice Bundle');
        $this->makeBundle($bob, 'public', true, 'Bob Bundle');

        $response = $this->actingAs($alice)->getJson('/library');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertContains('Alice Bundle', $names);
        $this->assertNotContains('Bob Bundle', $names);
    }

    public function test_visibility_private_never_leaks_other_users_private_rows(): void
    {
        // Explicit regression: even with ?visibility=private + is_library=all,
        // the creator scope upstream blocks any other user's privates
        // from showing up.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeBundle($alice, 'private', true, 'Alice Private');
        $this->makeBundle($bob, 'private', true, 'Bob Private');

        $response = $this->actingAs($alice)
            ->getJson('/library?is_library=all&visibility=private');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Alice Private'], $names);
    }

    // ── filters ─────────────────────────────────────────────────────────

    public function test_types_filter_narrows_to_subset(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeWorkout($alice, 'public', true, 'Push Workout');

        $response = $this->actingAs($alice)->getJson('/library?types=bundle,workout');
        $response->assertOk();
        $this->assertSame(2, $response->json('meta.total'));
        $types = collect($response->json('data'))->pluck('type')->unique()->sort()->values()->all();
        $this->assertSame(['bundle', 'workout'], $types);
    }

    public function test_visibility_filter_narrows_to_single_visibility(): void
    {
        $alice = User::factory()->create();
        $this->makeBundle($alice, 'public', true, 'Public Bundle');
        $this->makeBundle($alice, 'unlisted', true, 'Unlisted Bundle');
        $this->makeBundle($alice, 'private', true, 'Private Bundle');

        foreach (['public', 'unlisted', 'private'] as $vis) {
            $response = $this->actingAs($alice)->getJson("/library?types=bundle&visibility={$vis}");
            $response->assertOk();
            $names = collect($response->json('data'))->pluck('data.name')->all();
            $this->assertSame([ucfirst($vis) . ' Bundle'], $names);
        }
    }

    public function test_invalid_visibility_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->actingAs($alice)
            ->getJson('/library?visibility=fictional')
            ->assertStatus(422)
            ->assertJsonValidationErrors('visibility');
    }

    public function test_is_library_false_returns_only_hidden_rows(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library Item');
        $this->makeExercise($alice, 'public', false, 'Hidden Item');

        $response = $this->actingAs($alice)->getJson('/library?is_library=false');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Hidden Item'], $names);
    }

    public function test_is_library_all_returns_both(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library Item');
        $this->makeExercise($alice, 'public', false, 'Hidden Item');

        $response = $this->actingAs($alice)->getJson('/library?is_library=all');
        $response->assertOk();
        $this->assertSame(2, $response->json('meta.total'));
    }

    public function test_is_library_defaults_to_true(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library Item');
        $this->makeExercise($alice, 'public', false, 'Hidden Item');

        $response = $this->actingAs($alice)->getJson('/library');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Library Item'], $names);
    }

    public function test_invalid_is_library_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->actingAs($alice)
            ->getJson('/library?is_library=maybe')
            ->assertStatus(422)
            ->assertJsonValidationErrors('is_library');
    }

    public function test_is_forked_narrows_to_forks_or_originals(): void
    {
        $alice = User::factory()->create();
        // Minimal: flip `is_forked` directly to avoid wiring a full
        // ForkService call path — the filter is a plain column WHERE.
        $original = $this->makeExercise($alice, 'public', true, 'Original');
        $forked = $this->makeExercise($alice, 'public', true, 'Copy Of Squat');
        $forked->forceFill(['is_forked' => true])->save();

        $originals = $this->actingAs($alice)->getJson('/library?is_forked=false');
        $originals->assertOk();
        $this->assertSame(['Original'], collect($originals->json('data'))->pluck('data.name')->all());

        $forks = $this->actingAs($alice)->getJson('/library?is_forked=true');
        $forks->assertOk();
        $this->assertSame(['Copy Of Squat'], collect($forks->json('data'))->pluck('data.name')->all());
    }

    public function test_created_after_and_before_filter(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $mid = $this->makeExercise($alice, 'public', true, 'Mid');
        $recent = $this->makeExercise($alice, 'public', true, 'Recent');
        $old->forceFill(['created_at' => '2026-01-01 00:00:00'])->save();
        $mid->forceFill(['created_at' => '2026-02-15 00:00:00'])->save();
        $recent->forceFill(['created_at' => '2026-04-01 00:00:00'])->save();

        $window = $this->actingAs($alice)
            ->getJson('/library?created_after=2026-02-01&created_before=2026-03-01');
        $window->assertOk();
        $this->assertSame(['Mid'], collect($window->json('data'))->pluck('data.name')->all());
    }

    public function test_exercise_muscles_filter_narrows_to_matching_exercises(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $squat = $this->makeExercise($alice, 'public', true, 'Squat');

        // Attach an upper-chest atomic muscle to bench (so `chest`
        // group-name fan-out picks it up) and a non-chest muscle to
        // squat. Muscle names come from the seeded lookup table; the
        // service resolves group names first, so passing `chest` as
        // `?exercise_muscles=` matches any exercise tied to a muscle
        // in the Chest muscle_group.
        $chestMuscle = Muscle::where('name', 'Upper chest')->firstOrFail();
        $legMuscle = Muscle::where('name', '!=', $chestMuscle->name)
            ->whereHas('muscleGroup', fn ($q) => $q->where('name', '!=', 'Chest'))
            ->firstOrFail();

        $categoryId = \App\Models\Category::value('id');
        \App\Models\ExerciseMuscle::create([
            'exercise_id' => $bench->id,
            'muscle_id' => $chestMuscle->id,
            'category_id' => $categoryId,
        ]);
        \App\Models\ExerciseMuscle::create([
            'exercise_id' => $squat->id,
            'muscle_id' => $legMuscle->id,
            'category_id' => $categoryId,
        ]);

        $response = $this->actingAs($alice)->getJson('/library?types=exercise&exercise_muscles=chest');
        $response->assertOk();
        $this->assertSame(['Bench'], collect($response->json('data'))->pluck('data.name')->all());
    }

    public function test_search_matches_name_via_fts(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press');
        $this->makeExercise($alice, 'public', true, 'Overhead Press');
        $this->makeExercise($alice, 'public', true, 'Squat');

        $response = $this->actingAs($alice)->getJson('/library?search=press');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertCount(2, $names);
        $this->assertContains('Bench Press', $names);
        $this->assertContains('Overhead Press', $names);
    }

    public function test_combined_filters_return_intersection(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Exercise');
        $this->makeExercise($alice, 'private', true, 'Private Exercise');
        $this->makeBundle($alice, 'public', true, 'Public Bundle');
        $this->makeBundle($alice, 'private', true, 'Private Bundle');
        $this->makeWorkout($alice, 'public', true, 'Public Workout');

        $response = $this->actingAs($alice)
            ->getJson('/library?types=exercise,workout&visibility=public');
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->sort()->values()->all();
        $this->assertSame(['Public Exercise', 'Public Workout'], $names);
    }

    // ── sort ────────────────────────────────────────────────────────────

    public function test_sort_newest_puts_newest_first(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $c = $this->makeExercise($alice, 'public', true, 'Charlie');
        $a->forceFill(['created_at' => now()->subDays(3)])->save();
        $b->forceFill(['created_at' => now()->subDays(2)])->save();
        $c->forceFill(['created_at' => now()->subDays(1)])->save();

        $response = $this->actingAs($alice)->getJson('/library?types=exercise&sort=newest');
        $response->assertOk();
        $this->assertSame(
            ['Charlie', 'Bravo', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_oldest_puts_oldest_first(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $a->forceFill(['created_at' => now()->subDays(3)])->save();
        $b->forceFill(['created_at' => now()->subDays(1)])->save();

        $response = $this->actingAs($alice)->getJson('/library?types=exercise&sort=oldest');
        $response->assertOk();
        $this->assertSame(
            ['Alpha', 'Bravo'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_recently_updated_puts_most_recent_updated_at_first(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $a->forceFill(['updated_at' => now()->subDays(5)])->save();
        $b->forceFill(['updated_at' => now()->subHour()])->save();

        $response = $this->actingAs($alice)->getJson('/library?types=exercise&sort=recently_updated');
        $response->assertOk();
        $this->assertSame(
            ['Bravo', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_alphabetical_sorts_by_name_ascending(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Zulu');
        $this->makeExercise($alice, 'public', true, 'Alpha');
        $this->makeExercise($alice, 'public', true, 'Mike');

        $response = $this->actingAs($alice)->getJson('/library?types=exercise&sort=alphabetical');
        $response->assertOk();
        $this->assertSame(
            ['Alpha', 'Mike', 'Zulu'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_most_starred_orders_by_star_count_desc(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();

        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $c = $this->makeExercise($alice, 'public', true, 'Charlie');
        $b->stars()->create(['user_id' => $bob->id]);
        $b->stars()->create(['user_id' => $carol->id]);
        $c->stars()->create(['user_id' => $bob->id]);

        $response = $this->actingAs($alice)
            ->getJson('/library?types=exercise&sort=most_starred');
        $response->assertOk();
        $this->assertSame(
            ['Bravo', 'Charlie', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_invalid_sort_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->actingAs($alice)
            ->getJson('/library?sort=fictional')
            ->assertStatus(422)
            ->assertJsonValidationErrors('sort');
    }

    public function test_sort_relevance_without_search_falls_back_to_recently_updated(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $a->forceFill(['updated_at' => now()->subDays(5)])->save();
        $b->forceFill(['updated_at' => now()->subHour()])->save();

        $response = $this->actingAs($alice)
            ->getJson('/library?types=exercise&sort=relevance');
        $response->assertOk();
        $this->assertSame(
            ['Bravo', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }
}
