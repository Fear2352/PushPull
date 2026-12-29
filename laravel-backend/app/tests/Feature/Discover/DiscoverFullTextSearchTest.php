<?php

namespace Tests\Feature\Discover;

use App\Models\User;
use App\Services\Discover\DiscoverLegBuilder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Full-text search tests for `GET /discover`.
 *
 * These tests lock in the Postgres FTS behaviour introduced by future
 * feature 06 — weighted tsvector columns on name (A) and description
 * (B), `plainto_tsquery` / `phraseto_tsquery` / prefixed `to_tsquery`
 * branching, and the `sort=relevance` default on searches.
 *
 * The stemming config is `english` — `press` and `pressing` share a
 * stem, so a query for either finds rows containing either.
 */
class DiscoverFullTextSearchTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        // Auth-wall unification (2026-04-28): /discover is auth:sanctum-gated.
        // Default a viewer for every request; the FTS assertions don't depend
        // on viewer identity (they probe public assets) so a throwaway user
        // is fine.
        $this->actingAs(User::factory()->create());
    }

    // ── 4.1 simple term matches rows where term appears in name ────────

    public function test_simple_term_matches_name(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press', 'Barbell variation.');
        $this->makeExercise($alice, 'public', true, 'Squat', 'Barbell variation.');

        $response = $this->getJson('/discover?search=bench&types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Bench Press');
    }

    // ── 4.2 term matches rows where it appears only in description ─────

    public function test_term_matches_description_only(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Squat', 'Quadriceps and glutes.');
        $this->makeExercise($alice, 'public', true, 'Deadlift', 'Posterior chain.');

        $response = $this->getJson('/discover?search=quadriceps&types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Squat');
    }

    // ── 4.3 phrase `"chest press"` matches only adjacent phrase ────────

    public function test_phrase_query_matches_exact_adjacent_phrase(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Chest Press Machine', 'Seated press.');
        $this->makeExercise($alice, 'public', true, 'Chest Fly + Leg Press', 'Two movements.');

        $response = $this->getJson('/discover?search=' . urlencode('"chest press"') . '&types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.data.name', 'Chest Press Machine');
    }

    // ── 4.4 prefix suffix on last token matches partial words ──────────

    public function test_prefix_suffix_matches_stemmed_and_prefixed_words(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press', 'Compound lift.');
        $this->makeExercise($alice, 'public', true, 'Overhead Pressure Test', 'Not a real lift.');
        $this->makeExercise($alice, 'public', true, 'Squat', 'Lower body.');

        // `pres` as a typing-in-progress token should prefix-match both
        // "press" and "pressure".
        $response = $this->getJson('/discover?search=pres&types=exercise');

        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertContains('Bench Press', $names);
        $this->assertContains('Overhead Pressure Test', $names);
        $this->assertNotContains('Squat', $names);
    }

    // ── 4.5 relevance sort: name matches rank above description matches ─

    public function test_relevance_sort_ranks_name_above_description_only(): void
    {
        $alice = User::factory()->create();
        // Description-only match — gets weight B.
        $this->makeExercise($alice, 'public', true, 'Squat', 'Great for building the chest indirectly.');
        // Name match — gets weight A, should rank higher.
        $this->makeExercise($alice, 'public', true, 'Chest Fly', 'Isolation movement.');

        $response = $this->getJson('/discover?search=chest&types=exercise&sort=relevance');

        $response->assertOk();
        $response->assertJsonPath('data.0.data.name', 'Chest Fly');
        $response->assertJsonPath('data.1.data.name', 'Squat');
    }

    // ── 4.6 cursor pagination with relevance sort: no dupes, no skips ──

    public function test_relevance_cursor_pagination_has_no_duplicates_or_skips_across_insert(): void
    {
        $alice = User::factory()->create();
        for ($i = 1; $i <= 4; $i++) {
            $this->makeExercise($alice, 'public', true, "Bench Press {$i}", 'Chest compound.');
        }

        // Page 1: 2 items.
        $page1 = $this->getJson('/discover?search=bench&types=exercise&sort=relevance&per_page=2');
        $page1->assertOk();
        $page1->assertJsonCount(2, 'data');
        $page1->assertJsonPath('has_more', true);
        $cursor = $page1->json('next_cursor');
        $this->assertNotNull($cursor);

        // Insert a new matching row BETWEEN pages. A cursor-stable
        // paginator skips it on the next page (it's newer than the
        // cursor tuple).
        $this->makeExercise($alice, 'public', true, 'Bench Press NEW', 'Inserted mid-pagination.');

        $page2 = $this->getJson('/discover?search=bench&types=exercise&sort=relevance&per_page=2&cursor=' . urlencode($cursor));
        $page2->assertOk();
        $page2->assertJsonCount(2, 'data');

        // Combined list must have 4 distinct items, none from page 1.
        $page1Ids = collect($page1->json('data'))->pluck('data.id')->all();
        $page2Ids = collect($page2->json('data'))->pluck('data.id')->all();
        $this->assertEmpty(array_intersect($page1Ids, $page2Ids), 'cursor produced duplicates across pages');
        $this->assertCount(4, array_unique(array_merge($page1Ids, $page2Ids)));
    }

    // ── 4.7 malicious input (FTS operators) is escaped and doesn't error ─

    public function test_malicious_fts_operators_in_search_are_escaped(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Squat', 'Lower body.');

        // Raw FTS operators would crash `to_tsquery` without sanitisation.
        $response = $this->getJson('/discover?search=' . urlencode('!&|():*') . '&types=exercise');

        // Must NOT 500. An all-metacharacter query legitimately matches
        // nothing — the endpoint returns an empty data array.
        $response->assertOk();
        $response->assertJsonCount(0, 'data');
    }

    public function test_mixed_term_with_fts_operators_strips_operators_and_matches(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press', 'Compound lift.');

        $response = $this->getJson('/discover?search=' . urlencode('bench!') . '&types=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
    }

    // ── 4.8 default sort is newest when no search term is present ──────

    public function test_default_sort_is_newest_without_search(): void
    {
        $alice = User::factory()->create();
        $older = $this->makeExercise($alice, 'public', true, 'Older', 'Older row.');
        $older->update(['created_at' => now()->subDays(2), 'updated_at' => now()->subDays(2)]);
        $newer = $this->makeExercise($alice, 'public', true, 'Newer', 'Newer row.');
        $newer->update(['created_at' => now(), 'updated_at' => now()]);

        $response = $this->getJson('/discover?types=exercise');

        $response->assertOk();
        // Newest-first default ordering.
        $response->assertJsonPath('data.0.data.name', 'Newer');
        $response->assertJsonPath('data.1.data.name', 'Older');
    }

    public function test_default_sort_is_relevance_when_search_is_present(): void
    {
        $alice = User::factory()->create();
        // First asset created (oldest): strong match on the query.
        $first = $this->makeExercise($alice, 'public', true, 'Chest Press', 'Name match.');
        $first->update(['created_at' => now()->subDays(2), 'updated_at' => now()->subDays(2)]);
        // Second asset (newer): weak match (description-only).
        $second = $this->makeExercise($alice, 'public', true, 'Squat', 'Legs help stabilise the chest.');
        $second->update(['created_at' => now(), 'updated_at' => now()]);

        // No explicit sort. With search present the default should flip
        // to relevance — the name-match row wins over the newer row.
        $response = $this->getJson('/discover?search=chest&types=exercise');

        $response->assertOk();
        $response->assertJsonPath('data.0.data.name', 'Chest Press');
    }

    // ── buildTsQuery unit-style checks (sanitisation contract) ─────────

    public function test_build_ts_query_strips_metacharacters_and_appends_prefix(): void
    {
        $this->assertSame(
            'bench & press:*',
            DiscoverLegBuilder::buildTsQuery('bench press')
        );

        // `!`, `&`, `|`, `(`, `)`, `:`, `*`, `\`, `'`, `"`, `<`, `>`
        // all stripped.
        $this->assertSame(
            'foo & bar:*',
            DiscoverLegBuilder::buildTsQuery('foo!& |()bar:')
        );

        $this->assertSame('', DiscoverLegBuilder::buildTsQuery('  '));
        $this->assertSame('', DiscoverLegBuilder::buildTsQuery('!&|'));
    }
}
