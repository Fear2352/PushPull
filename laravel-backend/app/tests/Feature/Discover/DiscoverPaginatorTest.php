<?php

namespace Tests\Feature\Discover;

use App\Models\User;
use App\Models\VisibilityType;
use App\Services\Discover\DiscoverCursor;
use App\Services\Discover\DiscoverFilters;
use App\Services\Discover\DiscoverLegBuilder;
use App\Services\Discover\DiscoverPaginator;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Integration tests for {@see DiscoverPaginator}.
 *
 * Exercise all three sort modes, cursor continuation, tie-breaking,
 * and stability under insertions/deletions. Uses real Eloquent rows.
 */
class DiscoverPaginatorTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private DiscoverPaginator $paginator;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->paginator = new DiscoverPaginator();
    }

    private function publicId(): int
    {
        return VisibilityType::where('name', 'public')->value('id');
    }

    private function filters(array $overrides = []): DiscoverFilters
    {
        return new DiscoverFilters(
            types: $overrides['types'] ?? ['exercise', 'bundle', 'workout', 'program'],
            search: null,
            userId: null,
            sort: $overrides['sort'] ?? 'newest',
            isForked: null,
            isStarred: null,
            createdAfter: null,
            createdBefore: null,
            exerciseMuscleIds: [],
            exerciseCategoryIds: [],
            perPage: $overrides['perPage'] ?? 20,
        );
    }

    private function legs(DiscoverFilters $filters): DiscoverLegBuilder
    {
        return new DiscoverLegBuilder($filters, $this->publicId(), null);
    }

    /**
     * Backdate a model's created_at to ensure deterministic sort.
     */
    private function backdate(\Illuminate\Database\Eloquent\Model $model, string $ts): void
    {
        $model->created_at = Carbon::parse($ts);
        $model->save();
    }

    // ── Empty result ─────────────────────────────────────────────────────

    public function test_empty_database_returns_empty_page(): void
    {
        $filters = $this->filters();

        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 20);

        $this->assertCount(0, $page->rows);
        $this->assertNull($page->nextCursor);
        $this->assertFalse($page->hasMore);
    }

    // ── Single leg, single page ──────────────────────────────────────────

    public function test_single_leg_under_per_page_returns_all_rows_no_cursor(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'A');
        $this->makeExercise($alice, 'public', true, 'B');
        $this->makeExercise($alice, 'public', true, 'C');

        $filters = $this->filters(['types' => ['exercise']]);
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 20);

        $this->assertCount(3, $page->rows);
        $this->assertNull($page->nextCursor);
        $this->assertFalse($page->hasMore);
    }

    // ── Overfetch detection + hasMore cursor emission ────────────────────

    public function test_single_leg_over_per_page_emits_cursor_and_has_more(): void
    {
        $alice = User::factory()->create();
        // 5 rows, per_page = 3 → expect 3 on page, cursor set, has_more true.
        for ($i = 1; $i <= 5; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $this->backdate($ex, "2026-04-0{$i} 12:00:00");
        }

        $filters = $this->filters(['types' => ['exercise']]);
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 3);

        $this->assertCount(3, $page->rows);
        $this->assertTrue($page->hasMore);
        $this->assertNotNull($page->nextCursor);

        // Newest first: Ex5, Ex4, Ex3.
        $this->assertSame('Ex5', $page->rows[0]['row']->name);
        $this->assertSame('Ex4', $page->rows[1]['row']->name);
        $this->assertSame('Ex3', $page->rows[2]['row']->name);

        $decoded = DiscoverCursor::decode($page->nextCursor);
        $this->assertNotNull($decoded);
        $this->assertSame('exercise', $decoded['type']);
        $this->assertArrayNotHasKey('sort_value', $decoded);
    }

    // ── Multi-leg merged order ──────────────────────────────────────────

    public function test_multi_leg_merges_in_newest_order(): void
    {
        $alice = User::factory()->create();

        $ex = $this->makeExercise($alice, 'public', true, 'EX');
        $this->backdate($ex, '2026-04-09 12:00:00');

        $bundle = $this->makeBundle($alice, 'public', true, 'BD');
        $this->backdate($bundle, '2026-04-08 12:00:00');

        $workout = $this->makeWorkout($alice, 'public', true, 'WK');
        $this->backdate($workout, '2026-04-10 12:00:00');

        $program = $this->makeProgram($alice, 'public', true, 'PG');
        $this->backdate($program, '2026-04-07 12:00:00');

        $filters = $this->filters();
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 10);

        $this->assertCount(4, $page->rows);
        $this->assertSame('workout', $page->rows[0]['type']);   // 2026-04-10
        $this->assertSame('exercise', $page->rows[1]['type']);  // 2026-04-09
        $this->assertSame('bundle', $page->rows[2]['type']);    // 2026-04-08
        $this->assertSame('program', $page->rows[3]['type']);   // 2026-04-07
    }

    // ── Cursor continuation ──────────────────────────────────────────────

    public function test_cursor_continuation_returns_next_slice_without_overlap(): void
    {
        $alice = User::factory()->create();
        // 5 exercises, 5 workouts, per_page = 4.
        for ($i = 1; $i <= 5; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "EX{$i}");
            $this->backdate($ex, "2026-04-0{$i} 12:00:00");
            $wk = $this->makeWorkout($alice, 'public', true, "WK{$i}");
            $this->backdate($wk, "2026-04-0{$i} 08:00:00");
        }

        $filters = $this->filters(['types' => ['exercise', 'workout']]);

        // Page 1.
        $page1 = $this->paginator->paginate($this->legs($filters), $filters, null, 4);
        $this->assertCount(4, $page1->rows);
        $this->assertTrue($page1->hasMore);

        $page1Names = array_map(fn ($e) => $e['row']->name, $page1->rows);

        // Page 2.
        $cursor = DiscoverCursor::decode($page1->nextCursor);
        $page2 = $this->paginator->paginate($this->legs($filters), $filters, $cursor, 4);
        $this->assertCount(4, $page2->rows);

        $page2Names = array_map(fn ($e) => $e['row']->name, $page2->rows);

        // No overlap between the two pages.
        $this->assertEmpty(array_intersect($page1Names, $page2Names));

        // Page 3 — exactly 2 remaining rows.
        $cursor2 = DiscoverCursor::decode($page2->nextCursor);
        $page3 = $this->paginator->paginate($this->legs($filters), $filters, $cursor2, 4);

        $this->assertCount(2, $page3->rows);
        $this->assertFalse($page3->hasMore);
        $this->assertNull($page3->nextCursor);

        // Union of all pages = every row we seeded (10 total).
        $allNames = array_merge(
            $page1Names,
            $page2Names,
            array_map(fn ($e) => $e['row']->name, $page3->rows),
        );
        $this->assertCount(10, $allNames);
        $this->assertCount(10, array_unique($allNames));
    }

    // ── Same-timestamp tie-breaking via type_rank + id ──────────────────

    public function test_same_timestamp_ties_broken_by_type_rank_then_id(): void
    {
        $alice = User::factory()->create();

        $ts = '2026-04-09 12:00:00';

        $bundle = $this->makeBundle($alice, 'public', true, 'Bundle');
        $this->backdate($bundle, $ts);

        $workout = $this->makeWorkout($alice, 'public', true, 'Workout');
        $this->backdate($workout, $ts);

        $ex1 = $this->makeExercise($alice, 'public', true, 'Ex1');
        $this->backdate($ex1, $ts);

        $ex2 = $this->makeExercise($alice, 'public', true, 'Ex2');
        $this->backdate($ex2, $ts);

        $filters = $this->filters();
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 10);

        // Order: (ts DESC, type_rank ASC, id DESC).
        // All share ts; type_rank: exercise(1) < bundle(2) < workout(3).
        // Within exercises: id DESC → Ex2 before Ex1.
        $expected = ['Ex2', 'Ex1', 'Bundle', 'Workout'];
        $actual = array_map(fn ($e) => $e['row']->name, $page->rows);
        $this->assertSame($expected, $actual);
    }

    // ── sort=most_starred ────────────────────────────────────────────────

    public function test_most_starred_orders_by_stars_count_desc(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();

        $popular = $this->makeExercise($alice, 'public', true, 'Popular');
        $niche = $this->makeExercise($alice, 'public', true, 'Niche');
        $unstarred = $this->makeExercise($alice, 'public', true, 'Unstarred');

        // Popular: 3 stars, Niche: 1 star, Unstarred: 0 stars.
        $popular->stars()->create(['user_id' => $alice->id]);
        $popular->stars()->create(['user_id' => $bob->id]);
        $popular->stars()->create(['user_id' => $carol->id]);
        $niche->stars()->create(['user_id' => $bob->id]);

        $filters = $this->filters(['types' => ['exercise'], 'sort' => 'most_starred']);
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 10);

        $names = array_map(fn ($e) => $e['row']->name, $page->rows);
        $this->assertSame(['Popular', 'Niche', 'Unstarred'], $names);
    }

    public function test_most_starred_cursor_continuation_preserves_order(): void
    {
        $alice = User::factory()->create();
        // 5 distinct starring users so every (user, exercise) star pair is unique.
        $starrers = User::factory()->count(5)->create();

        // 5 exercises with descending star counts.
        for ($i = 0; $i < 5; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $this->backdate($ex, '2026-04-0' . (9 - $i) . ' 12:00:00');
            for ($s = 0; $s < (5 - $i); $s++) {
                $ex->stars()->create(['user_id' => $starrers[$s]->id]);
            }
        }
        // Star counts: Ex0=5, Ex1=4, Ex2=3, Ex3=2, Ex4=1

        $filters = $this->filters(['types' => ['exercise'], 'sort' => 'most_starred']);

        $page1 = $this->paginator->paginate($this->legs($filters), $filters, null, 2);
        $this->assertCount(2, $page1->rows);
        $this->assertSame('Ex0', $page1->rows[0]['row']->name);
        $this->assertSame('Ex1', $page1->rows[1]['row']->name);

        // Continuation.
        $cursor = DiscoverCursor::decode($page1->nextCursor);
        $this->assertNotNull($cursor);
        $this->assertArrayHasKey('sort_value', $cursor);
        $this->assertSame(4, $cursor['sort_value']);

        $page2 = $this->paginator->paginate($this->legs($filters), $filters, $cursor, 2);
        $this->assertCount(2, $page2->rows);
        $this->assertSame('Ex2', $page2->rows[0]['row']->name);
        $this->assertSame('Ex3', $page2->rows[1]['row']->name);

        $cursor2 = DiscoverCursor::decode($page2->nextCursor);
        $page3 = $this->paginator->paginate($this->legs($filters), $filters, $cursor2, 2);
        $this->assertCount(1, $page3->rows);
        $this->assertSame('Ex4', $page3->rows[0]['row']->name);
        $this->assertFalse($page3->hasMore);
    }

    // ── sort=most_forked ─────────────────────────────────────────────────

    public function test_most_forked_orders_by_forks_count_desc(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public', true, 'Original');
        $noForks = $this->makeExercise($alice, 'public', true, 'NoForks');

        // Create two forks of Original.
        \App\Models\Exercise::create([
            'name' => 'F1',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'forked_origin_id' => $original->id,
            'is_library' => true,
        ]);
        \App\Models\Exercise::create([
            'name' => 'F2',
            'description' => 'Forked copy.',
            'created_by' => $alice->id,
            'visibility_type_id' => $this->publicId(),
            'is_forked' => true,
            'forked_origin_id' => $original->id,
            'is_library' => true,
        ]);

        $filters = $this->filters(['types' => ['exercise'], 'sort' => 'most_forked']);
        $page = $this->paginator->paginate($this->legs($filters), $filters, null, 10);

        // Original has 2 forks → ranks first. The two forks + NoForks have 0 forks each.
        $this->assertSame('Original', $page->rows[0]['row']->name);
        $this->assertSame(2, $page->rows[0]['row']->forks_count);
    }

    // ── Stability under concurrent insertions ────────────────────────────

    public function test_pagination_stable_under_insertion_between_pages(): void
    {
        $alice = User::factory()->create();
        // Seed 4 exercises with ascending timestamps.
        for ($i = 1; $i <= 4; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $this->backdate($ex, "2026-04-0{$i} 12:00:00");
        }

        $filters = $this->filters(['types' => ['exercise']]);

        // Page 1: most recent 2.
        $page1 = $this->paginator->paginate($this->legs($filters), $filters, null, 2);
        $this->assertSame(['Ex4', 'Ex3'], array_map(fn ($e) => $e['row']->name, $page1->rows));

        // Now insert two NEW exercises with newer timestamps (simulating
        // concurrent writes between page fetches). They sit ABOVE the
        // cursor and should NOT appear on page 2.
        $newer1 = $this->makeExercise($alice, 'public', true, 'New1');
        $this->backdate($newer1, '2026-04-10 12:00:00');
        $newer2 = $this->makeExercise($alice, 'public', true, 'New2');
        $this->backdate($newer2, '2026-04-11 12:00:00');

        $cursor = DiscoverCursor::decode($page1->nextCursor);
        $page2 = $this->paginator->paginate($this->legs($filters), $filters, $cursor, 2);

        // Page 2 returns the next two OLDER rows, not the newly-inserted ones.
        $this->assertSame(['Ex2', 'Ex1'], array_map(fn ($e) => $e['row']->name, $page2->rows));
    }

    // ── Stability under deletion ────────────────────────────────────────

    public function test_pagination_stable_under_deletion_between_pages(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 4; $i++) {
            $ex = $this->makeExercise($alice, 'public', true, "Ex{$i}");
            $this->backdate($ex, "2026-04-0{$i} 12:00:00");
        }

        $filters = $this->filters(['types' => ['exercise']]);

        // Page 1.
        $page1 = $this->paginator->paginate($this->legs($filters), $filters, null, 2);
        $this->assertSame(['Ex4', 'Ex3'], array_map(fn ($e) => $e['row']->name, $page1->rows));

        // Delete Ex2 between pages.
        \App\Models\Exercise::where('name', 'Ex2')->first()->delete();

        $cursor = DiscoverCursor::decode($page1->nextCursor);
        $page2 = $this->paginator->paginate($this->legs($filters), $filters, $cursor, 2);

        // Page 2: Ex1 only (Ex2 is soft-deleted).
        $this->assertSame(['Ex1'], array_map(fn ($e) => $e['row']->name, $page2->rows));
        $this->assertFalse($page2->hasMore);
    }

    // ── Cursor traversing a type boundary ────────────────────────────────

    public function test_cursor_across_types_applies_type_rank_tiebreaker(): void
    {
        $alice = User::factory()->create();
        $ts = '2026-04-09 12:00:00';

        // Four rows all at the same ts, one per type.
        $ex = $this->makeExercise($alice, 'public', true, 'EX');
        $this->backdate($ex, $ts);
        $bundle = $this->makeBundle($alice, 'public', true, 'BD');
        $this->backdate($bundle, $ts);
        $workout = $this->makeWorkout($alice, 'public', true, 'WK');
        $this->backdate($workout, $ts);
        $program = $this->makeProgram($alice, 'public', true, 'PG');
        $this->backdate($program, $ts);

        $filters = $this->filters();

        // Page 1: expect EX, BD (per_page = 2).
        $page1 = $this->paginator->paginate($this->legs($filters), $filters, null, 2);
        $names1 = array_map(fn ($e) => $e['row']->name, $page1->rows);
        $this->assertSame(['EX', 'BD'], $names1);
        $this->assertTrue($page1->hasMore);

        // Page 2: expect WK, PG.
        $cursor = DiscoverCursor::decode($page1->nextCursor);
        $page2 = $this->paginator->paginate($this->legs($filters), $filters, $cursor, 2);
        $names2 = array_map(fn ($e) => $e['row']->name, $page2->rows);
        $this->assertSame(['WK', 'PG'], $names2);
    }
}
