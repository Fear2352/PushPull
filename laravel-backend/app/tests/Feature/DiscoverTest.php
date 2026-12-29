<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use App\Models\VisibilityType;
use App\Services\Discover\DiscoverCursor;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * HTTP-level tests for the unified `GET /discover` endpoint.
 *
 * The endpoint returns a mixed, cursor-paginated feed of public
 * assets across all four repo types. Filters are namespaced:
 * shared filters (`search`, `user`, `sort`, `is_forked`,
 * `is_starred`, `created_after`, `created_before`) touch every leg;
 * type-scoped filters (`exercise_muscles`, `exercise_categories`)
 * only touch the exercise leg.
 *
 * Response shape:
 *
 *   {
 *     "data":            [{ "type": "...", "data": Resource }, ...],
 *     "next_cursor":     string | null,
 *     "has_more":        boolean,
 *     "types_included":  ["exercise", "bundle", "workout", "program"],
 *     "warnings":        [string, ...]
 *   }
 *
 * This suite exercises the controller + FormRequest layer only.
 * The service / paginator / leg builder / cursor internals are
 * tested directly in tests/Feature/Discover and tests/Unit/Discover.
 */
class DiscoverTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    /**
     * Default viewer applied to every request via setUp's `actingAs` call.
     * Auth-wall unification (2026-04-28): every endpoint exercised here is
     * now `auth:sanctum`-gated, so a default authenticated viewer is the
     * cheapest way to keep the existing assertions valid. Tests that need a
     * different actor call `actingAs(...)` themselves.
     */
    protected User $viewer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->viewer = User::factory()->create();
        $this->actingAs($this->viewer);
    }

    private function publicId(): int
    {
        return VisibilityType::where('name', 'public')->value('id');
    }

    // ── Auth-wall + shape ───────────────────────────────────────────────

    public function test_discover_endpoint_requires_authentication(): void
    {
        // Auth-wall unification (2026-04-28): /discover is `auth:sanctum`-gated.
        // Override the setUp's default viewer by re-authing as nobody.
        \Auth::logout();
        $this->getJson('/discover')->assertStatus(401);
    }

    public function test_discover_endpoint_is_accessible_to_authenticated_users(): void
    {
        $this->getJson('/discover')->assertOk();
    }

    public function test_discover_response_has_expected_top_level_shape(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $response = $this->getJson('/discover');

        $response->assertOk();
        $response->assertJsonStructure([
            'data',
            'next_cursor',
            'has_more',
            'types_included',
            'warnings',
        ]);
    }

    public function test_each_item_has_type_discriminator_and_data_envelope(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');

        $response = $this->getJson('/discover');

        $response->assertJsonStructure([
            'data' => [
                '*' => ['type', 'data' => ['id', 'name', 'creator']],
            ],
        ]);
    }

    // ── Mixed feed across types ─────────────────────────────────────────

    public function test_returns_mixed_feed_across_all_types_when_no_types_filter(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeWorkout($alice, 'public', true, 'WK');
        $this->makeProgram($alice, 'public', true, 'PG');

        $response = $this->getJson('/discover');

        $response->assertOk();
        $response->assertJsonCount(4, 'data');
        $response->assertJsonPath('types_included', ['exercise', 'bundle', 'workout', 'program']);
    }

    public function test_filters_to_single_type_via_types_query_param(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);
        $this->makeBundle($alice, 'public', true);
        $this->makeWorkout($alice, 'public', true);

        $response = $this->getJson('/discover?types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.type', 'exercise');
        $response->assertJsonPath('types_included', ['exercise']);
    }

    public function test_filters_to_multiple_types_via_csv_param(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);
        $this->makeBundle($alice, 'public', true);
        $this->makeWorkout($alice, 'public', true);
        $this->makeProgram($alice, 'public', true);

        $response = $this->getJson('/discover?types=exercise,workout');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $response->assertJsonPath('types_included', ['exercise', 'workout']);
    }

    public function test_unknown_type_values_fall_back_to_all_types(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);
        $this->makeBundle($alice, 'public', true);

        $response = $this->getJson('/discover?types=log,metric');

        $response->assertOk();
        $response->assertJsonPath('types_included', ['exercise', 'bundle', 'workout', 'program']);
        $response->assertJsonCount(2, 'data');
    }

    // ── Visibility scoping ──────────────────────────────────────────────

    public function test_private_and_unlisted_assets_never_appear(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public EX');
        $this->makeExercise($alice, 'private', true, 'Private EX');
        $this->makeExercise($alice, 'unlisted', true, 'Unlisted EX');
        $this->makeBundle($alice, 'private', true, 'Private BD');
        $this->makeWorkout($alice, 'unlisted', true, 'Unlisted WK');

        $response = $this->getJson('/discover');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Public EX');
    }

    public function test_private_assets_of_authenticated_owner_are_also_excluded(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public');
        $this->makeExercise($alice, 'private', true, 'Alice Private');

        $response = $this->actingAs($alice)->getJson('/discover?types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Public');
    }

    // ── Search filter ───────────────────────────────────────────────────

    public function test_search_filter_applies_across_all_included_types(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Push Day');
        $this->makeExercise($alice, 'public', true, 'Squat');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeWorkout($alice, 'public', true, 'Pull Day');

        $response = $this->getJson('/discover?search=push');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
    }

    // ── User filter ─────────────────────────────────────────────────────

    public function test_user_filter_scopes_across_all_included_types(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $this->makeExercise($alice, 'public', true, 'Alice EX');
        $this->makeBundle($alice, 'public', true, 'Alice BD');
        $this->makeExercise($bob, 'public', true, 'Bob EX');

        $response = $this->getJson('/discover?user=alice');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
    }

    public function test_nonexistent_user_returns_empty_not_404(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $response = $this->getJson('/discover?user=ghost');

        $response->assertOk();
        $response->assertJsonCount(0, 'data');
        $response->assertJsonPath('warnings', []);
    }

    // ── Exercise muscle / category filters ──────────────────────────────

    public function test_exercise_muscles_filter_applies_only_to_exercise_leg_in_mixed_query(): void
    {
        $alice = User::factory()->create();
        $chestEx = $this->makeExercise($alice, 'public', true, 'Bench');
        $legEx = $this->makeExercise($alice, 'public', true, 'Squat');
        $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeWorkout($alice, 'public', true, 'WK');
        $this->makeProgram($alice, 'public', true, 'PG');

        $chest = $this->muscleForGroup('Chest');
        $quads = $this->muscleForGroup('Quads');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $chestEx->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $legEx->id, 'muscle_id' => $quads->id, 'category_id' => $primary->id]);

        $response = $this->getJson('/discover?exercise_muscles=chest');

        $response->assertOk();
        // Bench (exercise leg), BD, WK, PG → 4 items. Squat filtered out.
        $response->assertJsonCount(4, 'data');

        $names = collect($response->json('data'))
            ->map(fn ($i) => $i['data']['name'])
            ->sort()
            ->values()
            ->all();
        $this->assertSame(['BD', 'Bench', 'PG', 'WK'], $names);

        // Warning explaining that the filter was dropped from non-exercise legs.
        $warnings = $response->json('warnings');
        $this->assertNotEmpty($warnings);
        $this->assertStringContainsString('exercise_muscles', implode(' ', $warnings));
    }

    public function test_exercise_categories_filter_applies_only_to_exercise_leg(): void
    {
        $alice = User::factory()->create();
        $ex1 = $this->makeExercise($alice, 'public', true, 'Bench');
        $ex2 = $this->makeExercise($alice, 'public', true, 'Fly');

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        $secondary = Category::where('name', 'secondary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex1->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $ex2->id, 'muscle_id' => $chest->id, 'category_id' => $secondary->id]);

        $response = $this->getJson('/discover?types=exercise&exercise_categories=primary');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Bench');
    }

    public function test_muscle_name_resolution_is_case_insensitive(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true, 'Bench');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $response = $this->getJson('/discover?types=exercise&exercise_muscles=CHEST');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
    }

    public function test_unknown_muscle_names_are_dropped_with_warning(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $response = $this->getJson('/discover?types=exercise&exercise_muscles=frobnicate');

        $response->assertOk();
        $warnings = $response->json('warnings');
        $this->assertNotEmpty($warnings);
        $this->assertStringContainsString('muscle names', implode(' ', $warnings));
    }

    public function test_warns_when_exercise_muscles_set_without_exercise_type(): void
    {
        $alice = User::factory()->create();
        $this->makeBundle($alice, 'public', true);

        $response = $this->getJson('/discover?types=bundle&exercise_muscles=chest');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $warnings = $response->json('warnings');
        $this->assertStringContainsString('type `exercise` not included', implode(' ', $warnings));
    }

    public function test_warns_when_exercise_muscles_set_with_mixed_types(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'BD');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $response = $this->getJson('/discover?types=exercise,bundle&exercise_muscles=chest');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $warnings = $response->json('warnings');
        $this->assertStringContainsString('ignored for types', implode(' ', $warnings));
    }

    // ── Sort ────────────────────────────────────────────────────────────

    public function test_sort_newest_orders_by_created_at_desc(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $old->created_at = '2026-01-01 00:00:00';
        $old->save();
        $new = $this->makeExercise($alice, 'public', true, 'Recent');
        $new->created_at = '2026-04-09 00:00:00';
        $new->save();

        $response = $this->getJson('/discover?types=exercise');

        $response->assertJsonPath('data.0.data.name', 'Recent');
        $response->assertJsonPath('data.1.data.name', 'Old');
    }

    public function test_sort_most_starred_orders_by_stars_count_desc(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();
        $popular = $this->makeExercise($alice, 'public', true, 'Popular');
        $niche = $this->makeExercise($alice, 'public', true, 'Niche');
        $popular->stars()->create(['user_id' => $alice->id]);
        $popular->stars()->create(['user_id' => $bob->id]);
        $popular->stars()->create(['user_id' => $carol->id]);
        $niche->stars()->create(['user_id' => $alice->id]);

        $response = $this->getJson('/discover?types=exercise&sort=most_starred');

        $response->assertJsonPath('data.0.data.name', 'Popular');
        $response->assertJsonPath('data.0.data.stars_count', 3);
        $response->assertJsonPath('data.1.data.name', 'Niche');
    }

    public function test_sort_most_forked_orders_by_forks_count_desc(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public', true, 'Original');
        $this->makeExercise($alice, 'public', true, 'NoForks');
        Exercise::create([
            'name' => 'Fork1',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'forked_origin_id' => $original->id,
            'is_library' => true,
        ]);

        $response = $this->getJson('/discover?types=exercise&sort=most_forked');

        $response->assertJsonPath('data.0.data.name', 'Original');
    }

    public function test_sort_invalid_value_rejected_422(): void
    {
        $this->getJson('/discover?sort=weird')->assertStatus(422);
    }

    // ── is_forked filter ────────────────────────────────────────────────

    public function test_is_forked_true_returns_only_forked_assets(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public', true, 'Original');
        Exercise::create([
            'name' => 'Forked Copy',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'forked_origin_id' => $original->id,
            'is_library' => true,
        ]);

        $response = $this->getJson('/discover?types=exercise&is_forked=true');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Forked Copy');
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

        $response = $this->getJson('/discover?types=exercise&is_forked=false');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Original');
    }

    public function test_is_forked_absent_returns_both(): void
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

        $response = $this->getJson('/discover?types=exercise');
        $response->assertJsonCount(2, 'data');
    }

    // ── is_starred filter ───────────────────────────────────────────────

    // Auth-wall unification (2026-04-28): the previous
    // `test_is_starred_true_unauthenticated_returns_empty_with_warning` test
    // exercised an anonymous code path that no longer exists — the route is
    // `auth:sanctum`-gated, so the "unauthenticated → empty + warning"
    // branch in DiscoverService is dead. Test deleted; the warning string
    // it asserted (`is_starred filter requires authentication`) remains in
    // the service for now and may be removed in a follow-up cleanup.

    public function test_is_starred_true_authenticated_returns_only_starred(): void
    {
        $alice = User::factory()->create();
        $starred = $this->makeExercise($alice, 'public', true, 'Starred');
        $this->makeExercise($alice, 'public', true, 'Unstarred');
        $starred->stars()->create(['user_id' => $alice->id]);

        $response = $this->actingAs($alice)->getJson('/discover?types=exercise&is_starred=true');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Starred');
    }

    public function test_is_starred_false_authenticated_returns_only_not_starred(): void
    {
        $alice = User::factory()->create();
        $starred = $this->makeExercise($alice, 'public', true, 'Starred');
        $this->makeExercise($alice, 'public', true, 'Unstarred');
        $starred->stars()->create(['user_id' => $alice->id]);

        $response = $this->actingAs($alice)->getJson('/discover?types=exercise&is_starred=false');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Unstarred');
    }

    public function test_is_starred_populated_when_authenticated(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true);
        $ex->stars()->create(['user_id' => $alice->id]);

        $response = $this->actingAs($alice)->getJson('/discover?types=exercise');
        $response->assertJsonPath('data.0.data.is_starred', true);
    }

    // Auth-wall unification (2026-04-28): the previous
    // `test_is_starred_omitted_when_unauthenticated` test exercised the
    // unauthenticated discover path; now impossible under `auth:sanctum`.
    // Test deleted. `is_starred` is always projected when present.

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

        $response = $this->getJson('/discover?types=exercise&created_after=2026-04-09');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Recent');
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

        $response = $this->getJson('/discover?types=exercise&created_before=2026-01-01');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Old');
    }

    public function test_date_range_combined_returns_window(): void
    {
        $alice = User::factory()->create();
        $early = $this->makeExercise($alice, 'public', true, 'Early');
        $early->created_at = '2026-01-01 00:00:00';
        $early->save();
        $mid = $this->makeExercise($alice, 'public', true, 'Mid');
        $mid->created_at = '2026-02-15 00:00:00';
        $mid->save();
        $late = $this->makeExercise($alice, 'public', true, 'Late');
        $late->created_at = '2026-04-09 00:00:00';
        $late->save();

        $response = $this->getJson('/discover?types=exercise&created_after=2026-02-01&created_before=2026-03-01');

        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Mid');
    }

    public function test_invalid_date_format_returns_422(): void
    {
        $this->getJson('/discover?created_after=april-1')
            ->assertStatus(422);
    }

    // ── Pagination ──────────────────────────────────────────────────────

    public function test_per_page_below_1_rejected_422(): void
    {
        $this->getJson('/discover?per_page=0')->assertStatus(422);
    }

    public function test_per_page_above_100_rejected_422(): void
    {
        $this->getJson('/discover?per_page=500')->assertStatus(422);
    }

    public function test_cursor_pagination_returns_next_page_without_duplicates(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 5; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $ex->created_at = "2026-04-0{$i} 12:00:00";
            $ex->save();
        }

        $page1 = $this->getJson('/discover?types=exercise&per_page=3');
        $page1->assertOk();
        $page1->assertJsonCount(3, 'data');
        $page1->assertJsonPath('has_more', true);
        $cursor = $page1->json('next_cursor');
        $this->assertNotNull($cursor);

        $page1Names = collect($page1->json('data'))->pluck('data.name')->all();

        // Page 2 via cursor.
        $page2 = $this->getJson('/discover?types=exercise&per_page=3&cursor=' . urlencode($cursor));
        $page2->assertOk();
        $page2->assertJsonCount(2, 'data');
        $page2->assertJsonPath('has_more', false);
        $page2->assertJsonPath('next_cursor', null);

        $page2Names = collect($page2->json('data'))->pluck('data.name')->all();
        $this->assertEmpty(array_intersect($page1Names, $page2Names));
    }

    public function test_cursor_pagination_skips_deleted_rows_without_drift(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 4; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $ex->created_at = "2026-04-0{$i} 12:00:00";
            $ex->save();
        }

        $page1 = $this->getJson('/discover?types=exercise&per_page=2');
        $cursor = $page1->json('next_cursor');

        // Delete Ex2 between pages.
        Exercise::where('name', 'Ex2')->first()->delete();

        $page2 = $this->getJson('/discover?types=exercise&per_page=2&cursor=' . urlencode($cursor));
        $page2->assertOk();
        // Only Ex1 remains (Ex2 soft-deleted).
        $page2->assertJsonCount(1, 'data');
        $page2->assertJsonPath('data.0.data.name', 'Ex1');
    }

    public function test_cursor_pagination_stable_under_insertion_between_pages(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 4; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $ex->created_at = "2026-04-0{$i} 12:00:00";
            $ex->save();
        }

        $page1 = $this->getJson('/discover?types=exercise&per_page=2');
        $cursor = $page1->json('next_cursor');

        // Insert two newer rows mid-pagination. They should not appear on page 2.
        $newer1 = $this->makeExercise($alice, 'public', true, 'New1');
        $newer1->created_at = '2026-04-10 12:00:00';
        $newer1->save();
        $newer2 = $this->makeExercise($alice, 'public', true, 'New2');
        $newer2->created_at = '2026-04-11 12:00:00';
        $newer2->save();

        $page2 = $this->getJson('/discover?types=exercise&per_page=2&cursor=' . urlencode($cursor));
        $names = collect($page2->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Ex2', 'Ex1'], $names);
    }

    public function test_malformed_cursor_resets_to_first_page(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Ex1');

        $response = $this->getJson('/discover?types=exercise&cursor=!!garbage!!');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
    }

    // ── Tip commit hydration ────────────────────────────────────────────

    public function test_tip_commits_hydrated_for_bundles_workouts_programs(): void
    {
        $alice = User::factory()->create();

        $bundle = $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeBundleCommit($bundle);
        $workout = $this->makeWorkout($alice, 'public', true, 'WK');
        $this->makeWorkoutCommit($workout);
        $program = $this->makeProgram($alice, 'public', true, 'PG');
        $this->makeProgramCommit($program);

        $response = $this->getJson('/discover?types=bundle,workout,program');

        $response->assertOk();
        $response->assertJsonCount(3, 'data');
        foreach ($response->json('data') as $item) {
            $this->assertArrayHasKey('latest_commit', $item['data']);
            $this->assertNotNull($item['data']['latest_commit']);
        }
    }

    public function test_exercise_items_do_not_include_latest_commit(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $response = $this->getJson('/discover?types=exercise');

        $response->assertOk();
        $data = $response->json('data.0.data');
        $this->assertArrayNotHasKey('latest_commit', $data);
    }

    // ── Combined filter scenarios ───────────────────────────────────────

    public function test_combined_filters_user_plus_date_range_plus_muscle_works_in_single_query(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        // Alice: Bench (chest, in range), Squat (chest but out of range), Dip (no muscles)
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $bench->created_at = '2026-03-15 00:00:00';
        $bench->save();
        $squat = $this->makeExercise($alice, 'public', true, 'Squat');
        $squat->created_at = '2026-01-01 00:00:00';
        $squat->save();

        // Bob: chest exercise in range — should be excluded by user filter.
        $bobEx = $this->makeExercise($bob, 'public', true, 'Bob Bench');
        $bobEx->created_at = '2026-03-20 00:00:00';
        $bobEx->save();

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $bench->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $squat->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);
        ExerciseMuscle::create(['exercise_id' => $bobEx->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $response = $this->getJson('/discover?types=exercise&user=alice&exercise_muscles=chest&created_after=2026-03-01');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Bench');
    }
}
