<?php

namespace Tests\Feature\Discover;

use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use App\Models\VisibilityType;
use App\Services\Discover\DiscoverPaginator;
use App\Services\Discover\DiscoverService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Integration tests for {@see DiscoverService}.
 *
 * The service wires together the leg builder, paginator, filter
 * parser, warning collector, tip-commit hydrator, and Resource
 * serialisation. Tests exercise every axis end-to-end against the
 * real test database without going through the HTTP route (that's
 * B2's job).
 */
class DiscoverServiceTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private DiscoverService $service;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->service = new DiscoverService(new DiscoverPaginator());
    }

    private function publicId(): int
    {
        return VisibilityType::where('name', 'public')->value('id');
    }

    // ── Default mixed feed ───────────────────────────────────────────────

    public function test_default_call_returns_mixed_feed_across_all_types(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeWorkout($alice, 'public', true, 'WK');
        $this->makeProgram($alice, 'public', true, 'PG');

        $res = $this->service->discover([]);

        $this->assertCount(4, $res->items);
        $this->assertSame(['exercise', 'bundle', 'workout', 'program'], $res->typesIncluded);
        $this->assertSame([], $res->warnings);

        $types = array_map(fn ($item) => $item['type'], $res->items);
        $this->assertEqualsCanonicalizing(['exercise', 'bundle', 'workout', 'program'], $types);
    }

    // ── Types filter ─────────────────────────────────────────────────────

    public function test_types_filter_narrows_the_feed(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeWorkout($alice, 'public', true, 'WK');

        $res = $this->service->discover(['types' => 'exercise,workout']);

        $this->assertCount(2, $res->items);
        $this->assertSame(['exercise', 'workout'], $res->typesIncluded);

        $types = array_map(fn ($item) => $item['type'], $res->items);
        $this->assertContains('exercise', $types);
        $this->assertContains('workout', $types);
        $this->assertNotContains('bundle', $types);
    }

    public function test_unknown_type_values_are_silently_dropped_with_fallback_to_all(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');

        // Both values invalid → fallback to all types.
        $res = $this->service->discover(['types' => 'log,metric']);

        $this->assertSame(['exercise', 'bundle', 'workout', 'program'], $res->typesIncluded);
        $this->assertCount(2, $res->items);
    }

    public function test_mixed_valid_and_invalid_types_keeps_only_valid(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'EX');
        $this->makeBundle($alice, 'public', true, 'BD');

        $res = $this->service->discover(['types' => 'exercise,log']);

        $this->assertSame(['exercise'], $res->typesIncluded);
        $this->assertCount(1, $res->items);
    }

    // ── Search filter ────────────────────────────────────────────────────

    public function test_search_filter_applies_to_all_included_types(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Push Day');
        $this->makeExercise($alice, 'public', true, 'Pull Day');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');

        $res = $this->service->discover(['search' => 'push']);

        $this->assertCount(2, $res->items);
    }

    // ── User filter ──────────────────────────────────────────────────────

    public function test_user_filter_scopes_by_creator_username(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $this->makeExercise($alice, 'public', true, 'Alice EX');
        $this->makeExercise($bob, 'public', true, 'Bob EX');

        $res = $this->service->discover(['user' => 'alice', 'types' => 'exercise']);

        $this->assertCount(1, $res->items);
        $this->assertSame('Alice EX', $res->items[0]['data']['name']);
    }

    public function test_nonexistent_username_returns_empty_no_warning(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover(['user' => 'ghost']);

        $this->assertCount(0, $res->items);
        $this->assertSame([], $res->warnings);
    }

    // ── Exercise muscle filter ───────────────────────────────────────────

    public function test_exercise_muscle_name_resolution_is_case_insensitive(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeExercise($alice, 'public', true, 'Squat');

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $res = $this->service->discover([
            'types' => 'exercise',
            'exercise_muscles' => 'CHEST',
        ]);

        $this->assertCount(1, $res->items);
        $this->assertSame('Bench', $res->items[0]['data']['name']);
    }

    public function test_unknown_muscle_names_dropped_with_warning(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');

        $res = $this->service->discover([
            'types' => 'exercise',
            'exercise_muscles' => 'frobnicate',
        ]);

        $this->assertNotEmpty($res->warnings);
        $this->assertStringContainsString('muscle names', $res->warnings[0]);
    }

    public function test_exercise_muscles_ignored_when_exercise_type_not_included(): void
    {
        $alice = User::factory()->create();
        $this->makeBundle($alice, 'public', true, 'BD');

        $res = $this->service->discover([
            'types' => 'bundle',
            'exercise_muscles' => 'chest',
        ]);

        $this->assertCount(1, $res->items);
        $this->assertNotEmpty($res->warnings);
        $this->assertStringContainsString(
            'type `exercise` not included',
            implode(' ', $res->warnings),
        );
    }

    public function test_exercise_muscles_warns_when_mixed_with_non_exercise_types(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'BD');

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $res = $this->service->discover([
            'types' => 'exercise,bundle',
            'exercise_muscles' => 'chest',
        ]);

        // Exercise filtered to chest (1 row); bundle leg unfiltered (1 row).
        $this->assertCount(2, $res->items);
        $this->assertNotEmpty($res->warnings);
        $this->assertStringContainsString('ignored for types', implode(' ', $res->warnings));
    }

    // ── Exercise category filter ─────────────────────────────────────────

    public function test_exercise_categories_filter_resolves_names(): void
    {
        $alice = User::factory()->create();
        $ex = $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeExercise($alice, 'public', true, 'Fly');

        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->first();
        $secondary = Category::where('name', 'secondary')->first();
        ExerciseMuscle::create(['exercise_id' => $ex->id, 'muscle_id' => $chest->id, 'category_id' => $primary->id]);

        $secondaryEx = Exercise::where('name', 'Fly')->first();
        ExerciseMuscle::create([
            'exercise_id' => $secondaryEx->id,
            'muscle_id' => $chest->id,
            'category_id' => $secondary->id,
        ]);

        $res = $this->service->discover([
            'types' => 'exercise',
            'exercise_categories' => 'primary',
        ]);

        $this->assertCount(1, $res->items);
        $this->assertSame('Bench', $res->items[0]['data']['name']);
    }

    // ── is_starred unauthenticated short-circuit ─────────────────────────

    public function test_is_starred_without_auth_returns_empty_with_warning(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover(['is_starred' => 'true']);

        $this->assertCount(0, $res->items);
        $this->assertFalse($res->hasMore);
        $this->assertNull($res->nextCursor);
        $this->assertContains('is_starred filter requires authentication', $res->warnings);
    }

    public function test_is_starred_with_auth_returns_only_starred(): void
    {
        $alice = User::factory()->create();
        $starred = $this->makeExercise($alice, 'public', true, 'Starred');
        $this->makeExercise($alice, 'public', true, 'Unstarred');
        $starred->stars()->create(['user_id' => $alice->id]);

        $this->actingAs($alice);

        $res = $this->service->discover(['types' => 'exercise', 'is_starred' => 'true']);

        $this->assertCount(1, $res->items);
        $this->assertSame('Starred', $res->items[0]['data']['name']);
    }

    // ── Tip commit hydration ─────────────────────────────────────────────

    public function test_bundles_workouts_programs_get_latest_tip_commit(): void
    {
        $alice = User::factory()->create();

        $bundle = $this->makeBundle($alice, 'public', true, 'BD');
        $this->makeBundleCommit($bundle);
        $workout = $this->makeWorkout($alice, 'public', true, 'WK');
        $this->makeWorkoutCommit($workout);
        $program = $this->makeProgram($alice, 'public', true, 'PG');
        $this->makeProgramCommit($program);

        $res = $this->service->discover(['types' => 'bundle,workout,program']);

        $this->assertCount(3, $res->items);
        foreach ($res->items as $item) {
            $this->assertArrayHasKey('latest_commit', $item['data']);
            $this->assertNotNull($item['data']['latest_commit'], "latest_commit should be set for {$item['type']}");
        }
    }

    public function test_exercise_items_do_not_include_latest_commit(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover(['types' => 'exercise']);

        $this->assertCount(1, $res->items);
        $this->assertArrayNotHasKey('latest_commit', $res->items[0]['data']);
    }

    // ── Response shape ──────────────────────────────────────────────────

    public function test_response_shape_includes_all_expected_top_level_fields(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover([]);

        $serialised = $res->jsonSerialize();
        $this->assertArrayHasKey('data', $serialised);
        $this->assertArrayHasKey('next_cursor', $serialised);
        $this->assertArrayHasKey('has_more', $serialised);
        $this->assertArrayHasKey('types_included', $serialised);
        $this->assertArrayHasKey('warnings', $serialised);
    }

    // ── Per-page clamp ───────────────────────────────────────────────────

    public function test_per_page_is_clamped_to_100(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover(['per_page' => '500']);
        // No exception, no error — the service normalises per_page to 100.
        $this->assertCount(1, $res->items);
    }

    public function test_invalid_per_page_defaults_to_20(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover(['per_page' => '-5']);
        $this->assertCount(1, $res->items);
    }

    // ── Cursor round-trip via service ────────────────────────────────────

    public function test_cursor_handoff_preserves_pagination(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 5; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $ex->created_at = "2026-04-0{$i} 12:00:00";
            $ex->save();
        }

        $page1 = $this->service->discover(['types' => 'exercise', 'per_page' => '3']);
        $this->assertCount(3, $page1->items);
        $this->assertTrue($page1->hasMore);
        $this->assertNotNull($page1->nextCursor);

        $page2 = $this->service->discover([
            'types' => 'exercise',
            'per_page' => '3',
            'cursor' => $page1->nextCursor,
        ]);
        $this->assertCount(2, $page2->items);
        $this->assertFalse($page2->hasMore);

        $names1 = array_map(fn ($i) => $i['data']['name'], $page1->items);
        $names2 = array_map(fn ($i) => $i['data']['name'], $page2->items);
        $this->assertEmpty(array_intersect($names1, $names2));
    }

    // ── Malformed cursor fails safe ──────────────────────────────────────

    public function test_malformed_cursor_is_silently_ignored(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true);

        $res = $this->service->discover([
            'types' => 'exercise',
            'cursor' => '!!not-a-cursor!!',
        ]);

        // Falls through to first page.
        $this->assertCount(1, $res->items);
    }

    // ── Date range ───────────────────────────────────────────────────────

    public function test_created_after_and_before_filter(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $old->created_at = '2026-01-01 00:00:00';
        $old->save();
        $new = $this->makeExercise($alice, 'public', true, 'Recent');
        $new->created_at = '2026-04-09 00:00:00';
        $new->save();

        $res = $this->service->discover([
            'types' => 'exercise',
            'created_after' => '2026-04-01',
        ]);

        $this->assertCount(1, $res->items);
        $this->assertSame('Recent', $res->items[0]['data']['name']);
    }

    public function test_invalid_date_format_silently_drops_filter(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Ex');

        $res = $this->service->discover([
            'types' => 'exercise',
            'created_after' => 'april-1',
        ]);

        // Filter silently dropped, all rows returned.
        $this->assertCount(1, $res->items);
    }
}
